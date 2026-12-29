import type { ToolErrorCode } from "../../domain/tool-payload";
import type { Translator } from "./translator";

/** Codes where the database's own words help more than ours. */
const SHOW_MESSAGE = new Set<ToolErrorCode>(["query_failed", "unknown", "invalid_request", "connection_failed", "dbx_mcp_failed"]);

export function failureCopy(
  { code, message }: { code: ToolErrorCode; message: string },
  t: Translator,
): { title: string; detail: string | null } {
  return { title: t(`failure.${code}`), detail: SHOW_MESSAGE.has(code) ? message : null };
}
