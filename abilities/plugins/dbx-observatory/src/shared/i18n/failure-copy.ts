import type { ObservatoryErrorCode } from "../../../service/src/contract";
import type { Translator } from "./translator";

const FAILURE_KEYS: Record<ObservatoryErrorCode, string> = {
  dbx_mcp_missing: "failure.dbx_mcp_missing",
  dbx_mcp_failed: "failure.dbx_mcp_failed",
  connection_denied: "failure.connection_denied",
  connection_failed: "failure.connection_failed",
  query_failed: "failure.query_failed",
  unsupported_engine: "failure.unsupported_engine",
  invalid_request: "failure.invalid_request",
  unauthorized: "failure.unauthorized",
  not_implemented: "failure.not_implemented",
  not_found: "failure.not_found",
  unknown: "failure.unknown",
};

/** Human explanation of a service failure code; raw codes never reach the page. */
export function failureText(code: ObservatoryErrorCode | string, t: Translator): string {
  const key = FAILURE_KEYS[code as ObservatoryErrorCode] ?? FAILURE_KEYS.unknown;
  return t(key);
}
