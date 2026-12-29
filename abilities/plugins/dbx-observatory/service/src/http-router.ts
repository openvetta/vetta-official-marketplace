import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
  DEFAULT_QUERY_TIMEOUT_SEC,
  MAX_DESCRIBE_TABLES,
  MAX_QUERY_TIMEOUT_SEC,
  MAX_ROWS,
  MAX_SQL_CHARS,
  ROUTES,
  type DbxErrorCode,
  type ServiceErrorResponse,
  type ServiceFailure,
} from "./contract";
import { sanitizeErrorMessage } from "./dbx-mcp-client";
import type { DbxService } from "./dbx-service";
import { DbxError } from "./service-error";

/** Room for the longest accepted SQL in multi-byte characters. */
const MAX_BODY_BYTES = MAX_SQL_CHARS * 4 + 16 * 1024;

const HTTP_STATUS: Record<DbxErrorCode, number> = {
  dbx_mcp_missing: 503,
  dbx_mcp_failed: 502,
  read_only: 403,
  high_risk_blocked: 403,
  connection_denied: 403,
  connection_failed: 502,
  query_failed: 422,
  not_read_only: 422,
  write_outcome_unknown: 504,
  invalid_request: 400,
  unauthorized: 401,
  not_found: 404,
  unknown: 500,
};

class BodyTooLargeError extends Error {
  constructor() {
    super("Request body is too large.");
    this.name = "BodyTooLargeError";
  }
}

function failure(code: DbxErrorCode, message: string): ServiceFailure {
  return { code, message };
}

function toFailure(error: unknown): ServiceFailure {
  if (error instanceof DbxError) return error.toFailure();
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

type Body = Record<string, unknown>;

async function readJsonObject(request: IncomingMessage): Promise<Body> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readBodyText(request));
  } catch (error) {
    if (error instanceof BodyTooLargeError) throw error;
    throw new DbxError("invalid_request", "The request body is not valid JSON.");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new DbxError("invalid_request", "The request body must be a JSON object.");
  }
  return parsed as Body;
}

function optionalText(body: Body, name: string, maxChars = 500): string | undefined {
  const value = body[name];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value.trim() || value.length > maxChars) {
    throw new DbxError("invalid_request", `${name} must be a non-empty string of at most ${maxChars} characters.`);
  }
  return value;
}

function requiredText(body: Body, name: string, maxChars?: number): string {
  const value = optionalText(body, name, maxChars);
  if (value === undefined) throw new DbxError("invalid_request", `${name} is required.`);
  return value;
}

function integer(body: Body, name: string, max: number, fallback: number): number {
  const value = body[name];
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max) {
    throw new DbxError("invalid_request", `${name} must be an integer between 1 and ${max}.`);
  }
  return value;
}

function optional<K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> {
  return value === undefined ? {} : ({ [key]: value } as Partial<Record<K, V>>);
}

function sqlRequest(body: Body) {
  return {
    connectionId: requiredText(body, "connectionId"),
    sql: requiredText(body, "sql", MAX_SQL_CHARS),
    ...optional("database", optionalText(body, "database")),
  };
}

function tableNames(body: Body): string[] | undefined {
  const value = body.tables;
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > MAX_DESCRIBE_TABLES || value.some((name) => typeof name !== "string" || !name)) {
    throw new DbxError("invalid_request", `tables must list at most ${MAX_DESCRIBE_TABLES} table names.`);
  }
  return value as string[];
}

type Handler = (service: DbxService, request: IncomingMessage) => Promise<unknown>;

const timeoutSec = (body: Body) => integer(body, "timeoutSec", MAX_QUERY_TIMEOUT_SEC, DEFAULT_QUERY_TIMEOUT_SEC);
const key = (route: { method: string; path: string }): string => `${route.method} ${route.path}`;

const HANDLERS = new Map<string, Handler>([
  [key(ROUTES.health), async (service) => service.health()],
  [key(ROUTES.connections), async (service, request) => service.connections((await readJsonObject(request)).refresh === true)],
  [
    key(ROUTES.query),
    async (service, request) => {
      const body = await readJsonObject(request);
      return service.query({
        ...sqlRequest(body),
        maxRows: integer(body, "maxRows", MAX_ROWS, MAX_ROWS),
        timeoutSec: timeoutSec(body),
      });
    },
  ],
  [
    key(ROUTES.execute),
    async (service, request) => {
      const body = await readJsonObject(request);
      return service.execute({ ...sqlRequest(body), timeoutSec: timeoutSec(body) });
    },
  ],
  [key(ROUTES.explain), async (service, request) => service.explain(sqlRequest(await readJsonObject(request)))],
  [
    key(ROUTES.schema),
    async (service, request) => {
      const body = await readJsonObject(request);
      return service.schema({
        connectionId: requiredText(body, "connectionId"),
        ...optional("database", optionalText(body, "database")),
        ...optional("schema", optionalText(body, "schema")),
        ...optional("keyword", optionalText(body, "keyword")),
        ...optional("tables", tableNames(body)),
      });
    },
  ],
  [key(ROUTES.settingsGet), async (service) => service.settings()],
  [key(ROUTES.settingsPut), async (service, request) => service.updateSettings(await readJsonObject(request))],
]);

async function route(service: DbxService, token: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (!isLocalHost(request.headers.host)) {
    replyFailure(response, failure("invalid_request", "Host is not allowed."), 403);
    return;
  }
  if (!isAuthorized(request, token)) {
    replyFailure(response, failure("unauthorized", "Unauthorized."));
    return;
  }
  const { pathname } = new URL(request.url ?? "/", "http://127.0.0.1");
  const handler = HANDLERS.get(`${request.method ?? "GET"} ${pathname}`);
  if (!handler) {
    replyFailure(response, failure("not_found", "No such endpoint."));
    return;
  }
  reply(response, 200, await handler(service, request));
}

export function createDbxHttpServer(service: DbxService, token: string): Server {
  return createServer((request, response) => {
    void route(service, token, request, response).catch((error: unknown) => {
      if (error instanceof BodyTooLargeError) replyFailure(response, failure("invalid_request", error.message), 413);
      else replyFailure(response, toFailure(error));
    });
  });
}
