import type { MailErrorCode, MailFailure } from "./contract";

export class MailServiceError extends Error {
  constructor(readonly code: MailErrorCode, message: string) {
    super(message);
    this.name = "MailServiceError";
  }
}

const NETWORK_CODES = new Set(["ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EHOSTUNREACH", "ENETUNREACH", "EAI_AGAIN", "EPIPE", "ESOCKET", "EDNS", "ECONNECTION", "NoConnection", "EConnectionClosed"]);
const TIMEOUT_CODES = new Set(["ETIMEDOUT", "ETIMEOUT", "CONNECT_TIMEOUT", "GREETING_TIMEOUT", "UPGRADE_TIMEOUT"]);

function field(error: unknown, name: string): unknown {
  return error !== null && typeof error === "object" ? (error as Record<string, unknown>)[name] : undefined;
}

function describe(error: unknown): string {
  const response = field(error, "responseText") ?? field(error, "response");
  const message = error instanceof Error ? error.message : String(error);
  const detail = typeof response === "string" && response.trim() ? response.trim() : message;
  return detail.replace(/\s+/gu, " ").slice(0, 400);
}

function classify(error: unknown): MailErrorCode {
  const code = String(field(error, "code") ?? "");
  if (field(error, "authenticationFailed") === true || code === "EAUTH") return "auth_failed";
  if (TIMEOUT_CODES.has(code)) return "timeout";
  if (code.startsWith("ERR_TLS") || code.startsWith("ERR_SSL") || code === "ETLS" || code.includes("CERT") || code.includes("SELF_SIGNED")) return "tls_failed";
  if (NETWORK_CODES.has(code)) return "unreachable";
  if (code === "EENVELOPE" || code === "EMESSAGE") return "rejected";
  return "unknown";
}

export function toFailure(error: unknown): MailFailure {
  if (error instanceof MailServiceError) return { code: error.code, message: error.message };
  return { code: classify(error), message: describe(error) };
}

/** Whether another network route could help. A server that answered will answer the same through a proxy. */
export function isRouteFailure(error: unknown): boolean {
  return ["unreachable", "timeout"].includes(toFailure(error).code);
}
