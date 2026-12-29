import { ObservatoryRequestError } from "../domain/observatory-client";
import { failureResult, NEXT_STEP_SERVICE_UNAVAILABLE, type ToolErrorCode, type ToolFailureResult } from "./tool-result";

function failureCode(code: string): { code: ToolErrorCode; nextStep?: string } {
  switch (code) {
    case "dbx_mcp_missing":
      return { code: "dbx_mcp_missing" };
    case "dbx_mcp_failed":
      return { code: "dbx_mcp_unavailable" };
    case "not_implemented":
      return {
        code: "service_not_implemented",
        nextStep:
          "This read-only endpoint is not implemented by the installed collection service yet. Tell the user to update the plugin or wait for a newer release; do not retry in a loop.",
      };
    case "unauthorized":
      return {
        code: "service_unauthorized",
        nextStep: "The local collection service rejected the request. Ask the user to reload or restart the plugin.",
      };
    case "connection_denied":
      return { code: "upstream_connection_denied" };
    case "connection_failed":
      return { code: "upstream_connection_failed" };
    case "query_failed":
      return { code: "upstream_query_failed" };
    case "invalid_request":
      return { code: "invalid_argument" };
    default:
      return { code: "service_error" };
  }
}

/** Maps a thrown service/client error into the stable tool failure envelope. */
export function failureFromError(tool: string, error: unknown): ToolFailureResult {
  if (error instanceof ObservatoryRequestError) {
    const mapped = failureCode(error.failure.code);
    const nextStep =
      mapped.nextStep ??
      (mapped.code === "dbx_mcp_missing"
        ? "Ask the user to install DBX (which provides dbx-mcp) or set the dbx-mcp path in the DBX Observatory plugin settings, then retry."
        : mapped.code === "invalid_argument"
          ? "Check the arguments against the tool parameter limits and call the tool again."
          : "Tell the user what the local DBX Observatory service reported and suggest checking the connection in DBX and the DBX Observatory workspace view.");
    return failureResult(tool, {
      code: mapped.code,
      message: error.failure.message,
      nextStep,
      ...(error.failure.upstreamCode ? { upstreamCode: error.failure.upstreamCode } : {}),
    });
  }
  const message = error instanceof Error ? error.message : String(error);
  return failureResult(tool, {
    code: "service_unavailable",
    message: `The DBX Observatory local service failed: ${message}`,
    nextStep: NEXT_STEP_SERVICE_UNAVAILABLE,
  });
}
