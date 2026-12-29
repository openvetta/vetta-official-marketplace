import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
  METRIC_KEYS,
  ROUTES,
  type ObservatoryErrorCode,
  type SampleNowRequest,
  type ServiceErrorResponse,
  type ServiceFailure,
  type SettingsUpdate,
} from "./contract";
import { DbxMcpError, sanitizeErrorMessage } from "./dbx-mcp-client";
import type { ObservatoryBackend } from "./observatory-service";
import { ServiceFailureError } from "./service-error";

const MAX_BODY_BYTES = 64 * 1024;

const HTTP_STATUS: Record<ObservatoryErrorCode, number> = {
  dbx_mcp_missing: 503,
  dbx_mcp_failed: 502,
  connection_denied: 403,
  connection_failed: 502,
  query_failed: 422,
  unsupported_engine: 422,
  invalid_request: 400,
  unauthorized: 401,
  not_implemented: 501,
  not_found: 404,
  unknown: 500,
};

class BodyTooLargeError extends Error {
  constructor() {
    super("Request body is too large.");
    this.name = "BodyTooLargeError";
  }
}

function failure(code: ObservatoryErrorCode, message: string): ServiceFailure {
  return { code, message };
}

function toFailure(error: unknown): ServiceFailure {
  if (error instanceof DbxMcpError) return error.toFailure();
  if (error instanceof ServiceFailureError) return error.toFailure();
  return {
    code: "unknown",
    message: sanitizeErrorMessage(error instanceof Error ? error.message : String(error)),
  };
}

function isAuthorized(request: IncomingMessage, token: string): boolean {
  const given = Buffer.from(request.headers.authorization ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function isLocalHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  const trimmed = hostHeader.trim().toLowerCase();
  let hostname: string;
  if (trimmed.startsWith("[")) {
    const end = trimmed.indexOf("]");
    if (end < 0) return false;
    hostname = trimmed.slice(1, end);
  } else {
    hostname = trimmed.split(":")[0] ?? "";
  }
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
}

function reply(response: ServerResponse, status: number, body: unknown): void {
  if (response.destroyed) return;
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(body));
}

function replyFailure(response: ServerResponse, value: ServiceFailure, statusOverride?: number): void {
  const body: ServiceErrorResponse = { error: value };
  reply(response, statusOverride ?? HTTP_STATUS[value.code] ?? 500, body);
}

async function readBodyText(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new BodyTooLargeError();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function readJsonObject(request: IncomingMessage, allowEmpty: boolean): Promise<Record<string, unknown>> {
  const text = await readBodyText(request);
  if (!text.trim()) {
    if (allowEmpty) return {};
    throw new ServiceFailureError("invalid_request", "A JSON body is required.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ServiceFailureError("invalid_request", "The request body is not valid JSON.");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ServiceFailureError("invalid_request", "The request body must be a JSON object.");
  }
  return parsed as Record<string, unknown>;
}

function allowedQuery(url: URL, allowed: readonly string[]): void {
  const allowedSet = new Set(allowed);
  for (const key of url.searchParams.keys()) {
    if (!allowedSet.has(key)) {
      throw new ServiceFailureError("invalid_request", `Unknown query parameter: ${key}`);
    }
  }
}

function requiredString(url: URL, name: string): string {
  const value = url.searchParams.get(name);
  if (value === null || !value.trim()) {
    throw new ServiceFailureError("invalid_request", `${name} is required.`);
  }
  return value;
}

function optionalString(url: URL, name: string): string | undefined {
  if (!url.searchParams.has(name)) return undefined;
  const value = url.searchParams.get(name);
  if (value === null || !value.trim()) {
    throw new ServiceFailureError("invalid_request", `${name} must not be empty.`);
  }
  return value;
}

function numberParam(url: URL, name: string): number {
  const raw = url.searchParams.get(name);
  if (raw === null || !raw.trim()) {
    throw new ServiceFailureError("invalid_request", `${name} is required.`);
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new ServiceFailureError("invalid_request", `${name} must be a number.`);
  }
  return value;
}

function optionalPositiveInteger(url: URL, name: string): number | undefined {
  if (!url.searchParams.has(name)) return undefined;
  const value = numberParam(url, name);
  if (!Number.isInteger(value) || value <= 0) {
    throw new ServiceFailureError("invalid_request", `${name} must be a positive integer.`);
  }
  return value;
}

async function route(
  backend: ObservatoryBackend,
  token: string,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  if (!isLocalHost(request.headers.host)) {
    replyFailure(response, failure("invalid_request", "Host is not allowed."), 403);
    return;
  }
  if (!isAuthorized(request, token)) {
    replyFailure(response, failure("unauthorized", "Unauthorized."));
    return;
  }
  const method = request.method ?? "GET";
  const url = new URL(request.url ?? "/", "http://127.0.0.1");

  if (method === "GET" && url.pathname === ROUTES.health.path) {
    allowedQuery(url, []);
    reply(response, 200, backend.health());
    return;
  }

  if (method === "GET" && url.pathname === ROUTES.connections.path) {
    allowedQuery(url, ["refresh"]);
    const refreshRaw = url.searchParams.get("refresh");
    if (refreshRaw !== null && !["1", "true", "0", "false"].includes(refreshRaw)) {
      throw new ServiceFailureError("invalid_request", "refresh must be 1, true, 0 or false.");
    }
    const refresh = refreshRaw === "1" || refreshRaw === "true";
    reply(response, 200, await backend.connections({ refresh }));
    return;
  }

  if (method === "GET" && url.pathname === ROUTES.overview.path) {
    allowedQuery(url, []);
    reply(response, 200, backend.overview());
    return;
  }

  if (method === "GET" && url.pathname === ROUTES.series.path) {
    allowedQuery(url, ["connectionId", "metric", "from", "to", "stepSec"]);
    const connectionId = requiredString(url, "connectionId");
    const metric = requiredString(url, "metric");
    if (!(METRIC_KEYS as readonly string[]).includes(metric)) {
      throw new ServiceFailureError("invalid_request", "Unknown metric.");
    }
    const from = numberParam(url, "from");
    const to = numberParam(url, "to");
    if (from >= to) throw new ServiceFailureError("invalid_request", "from must be earlier than to.");
    const stepSec = optionalPositiveInteger(url, "stepSec");
    reply(
      response,
      200,
      await backend.series({
        connectionId,
        metric: metric as (typeof METRIC_KEYS)[number],
        from,
        to,
        ...(stepSec !== undefined ? { stepSec } : {}),
      }),
    );
    return;
  }

  if (method === "GET" && url.pathname === ROUTES.slowQueries.path) {
    allowedQuery(url, ["connectionId"]);
    reply(response, 200, await backend.slowQueries(requiredString(url, "connectionId")));
    return;
  }

  if (method === "GET" && url.pathname === ROUTES.capacity.path) {
    allowedQuery(url, ["connectionId", "database"]);
    const connectionId = requiredString(url, "connectionId");
    const database = optionalString(url, "database");
    reply(response, 200, await backend.capacity({ connectionId, ...(database !== undefined ? { database } : {}) }));
    return;
  }

  if (method === "GET" && url.pathname === ROUTES.blocking.path) {
    allowedQuery(url, ["connectionId"]);
    reply(response, 200, await backend.blocking(requiredString(url, "connectionId")));
    return;
  }

  if (method === "GET" && url.pathname === ROUTES.alerts.path) {
    allowedQuery(url, []);
    reply(response, 200, backend.alerts());
    return;
  }

  if (method === "GET" && url.pathname === ROUTES.settingsGet.path) {
    allowedQuery(url, []);
    reply(response, 200, backend.settings());
    return;
  }

  if (method === "PUT" && url.pathname === ROUTES.settingsPut.path) {
    allowedQuery(url, []);
    const body = await readJsonObject(request, false);
    reply(response, 200, await backend.updateSettings(body as SettingsUpdate));
    return;
  }

  if (method === "POST" && url.pathname === ROUTES.sampleNow.path) {
    allowedQuery(url, []);
    const body = await readJsonObject(request, true);
    for (const key of Object.keys(body)) {
      if (key !== "connectionId") {
        throw new ServiceFailureError("invalid_request", `Unknown field: ${key}`);
      }
    }
    let input: SampleNowRequest = {};
    if ("connectionId" in body) {
      if (typeof body.connectionId !== "string" || !body.connectionId.trim()) {
        throw new ServiceFailureError("invalid_request", "connectionId must be a non-empty string.");
      }
      input = { connectionId: body.connectionId };
    }
    reply(response, 200, await backend.sampleNow(input));
    return;
  }

  replyFailure(response, failure("not_found", "No such endpoint."));
}

export function createDbxHttpServer(backend: ObservatoryBackend, token: string): Server {
  return createServer((request, response) => {
    void route(backend, token, request, response).catch((error: unknown) => {
      if (error instanceof BodyTooLargeError) {
        replyFailure(response, failure("invalid_request", error.message), 413);
        return;
      }
      replyFailure(response, toFailure(error));
    });
  });
}
