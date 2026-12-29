import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { MailAccountConfig, MailErrorCode, MailSearchRequest, OutgoingMail } from "./contract";
import { MailServiceError, toFailure } from "./failures";
import type { MailHub } from "./mail-hub";

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const LONGEST_WAIT_MS = 55_000;
const HTTP_STATUS: Record<MailErrorCode, number> = {
  invalid_request: 400, auth_failed: 422, not_found: 404, rejected: 422, unreachable: 502, tls_failed: 502, timeout: 504, unknown: 500
};

function isAuthorized(request: IncomingMessage, token: string): boolean {
  const given = Buffer.from(request.headers.authorization ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function readBody<T>(request: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new MailServiceError("invalid_request", "The request is too large.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as T;
  } catch {
    throw new MailServiceError("invalid_request", "The request is not valid JSON.");
  }
}

function reply(response: ServerResponse, status: number, body: unknown): void {
  if (response.destroyed) return;
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(body));
}

async function handle(hub: MailHub, request: IncomingMessage, response: ServerResponse): Promise<unknown> {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  switch (`${request.method} ${url.pathname}`) {
    case "GET /health":
      return { ok: true };
    case "PUT /accounts":
      hub.configure((await readBody<{ accounts: MailAccountConfig[] }>(request)).accounts);
      return { ok: true };
    case "POST /test":
      return hub.test(await readBody<MailAccountConfig>(request));
    case "GET /updates": {
      const number = (name: string) => (url.searchParams.has(name) ? Number(url.searchParams.get(name)) : undefined);
      const wait = Math.min(LONGEST_WAIT_MS, number("wait") || 0);
      const gone = new AbortController();
      response.once("close", () => gone.abort());
      return hub.updates(number("after"), number("revision"), wait, gone.signal);
    }
    case "POST /folders":
      return { folders: await hub.folders((await readBody<{ accountId: string }>(request)).accountId) };
    case "POST /search":
      return hub.search(await readBody<MailSearchRequest>(request));
    case "POST /message":
      return hub.read((await readBody<{ id: string }>(request)).id);
    case "POST /send": {
      const { accountId, mail } = await readBody<{ accountId: string; mail: OutgoingMail }>(request);
      return hub.send(accountId, mail);
    }
    default:
      throw new MailServiceError("not_found", "No such endpoint.");
  }
}

export function createMailServer(hub: MailHub, token: string): Server {
  return createServer((request, response) => {
    if (!isAuthorized(request, token)) return reply(response, 401, { error: { code: "invalid_request", message: "Unauthorized" } });
    handle(hub, request, response).then(
      (body) => reply(response, 200, body),
      (error: unknown) => {
        const failure = toFailure(error);
        reply(response, HTTP_STATUS[failure.code], { error: failure });
      }
    );
  });
}
