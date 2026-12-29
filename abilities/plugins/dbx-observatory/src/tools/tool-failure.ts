import type { DbxErrorCode } from "../../service/src/contract";
import { toFailure } from "../domain/dbx-client";
import type { ToolErrorCode, ToolFailure } from "../domain/tool-payload";

const NEXT_STEPS: Record<DbxErrorCode, string> = {
  dbx_mcp_missing: "Ask the user to install DBX, or to set the dbx-mcp path in Vetta Settings → DBX.",
  dbx_mcp_failed: "Tell the user dbx-mcp did not respond and suggest opening DBX and checking its MCP settings.",
  read_only: "DBX only allows reading here. Ask the user to allow writes in DBX Settings → MCP. Do not try another route.",
  high_risk_blocked:
    "DBX blocks high-risk SQL (DDL, or UPDATE/DELETE without WHERE) by default. Ask the user to turn it on in DBX Settings → MCP, or use a narrower statement. Do not try to get around it.",
  connection_denied: "DBX does not expose this connection or database. Ask the user to allow it in DBX Settings → MCP.",
  connection_failed: "The database could not be reached. Ask the user to check the connection in DBX.",
  query_failed: "Read the database error, check names with dbx_schema, then correct the SQL.",
  not_read_only: "dbx_query only accepts one read-only statement. Use dbx_execute for anything that writes or for scripts.",
  write_outcome_unknown:
    "The write may or may not have been applied. Check with dbx_query first. Do NOT run it again before checking.",
  invalid_request: "Correct the arguments and try again.",
  unauthorized: "Ask the user to reload the DBX plugin.",
  not_found: "Call dbx_connections to list what is available.",
  unknown: "Tell the user what went wrong. If this was a write, check the data with dbx_query before trying again.",
};

export function failure(code: ToolErrorCode, message: string, nextStep: string, candidates?: unknown[]): ToolFailure {
  return { ok: false, error: { code, message, nextStep, ...(candidates ? { candidates } : {}) } };
}

export function failureFrom(error: unknown): ToolFailure {
  const { code, message } = toFailure(error);
  return failure(code, message, NEXT_STEPS[code]);
}
