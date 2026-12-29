import type { ConnectionSummary, OverviewResponse } from "../../service/src/contract";
import type { ObservatoryApi } from "../domain/observatory-client";
import { resolveConnection, toConnectionCandidate, type ConnectionCandidate } from "./connection-resolver";
import {
  failureResult,
  NEXT_STEP_CONNECTION_AMBIGUOUS,
  NEXT_STEP_CONNECTION_NOT_ENABLED,
  NEXT_STEP_CONNECTION_NOT_FOUND,
  NEXT_STEP_DBX_MISSING,
  type ToolFailureResult,
} from "./tool-result";

export type ConnectionLookup =
  | { ok: true; overview: OverviewResponse; connection: ConnectionSummary }
  | { ok: false; result: ToolFailureResult };

/** Read-only guard: reports dbx-mcp problems instead of pretending there are no connections. */
export function dbxMcpFailure(tool: string, overview: OverviewResponse): ToolFailureResult | null {
  const { dbxMcp } = overview;
  if (dbxMcp.state === "missing") {
    return failureResult(tool, {
      code: "dbx_mcp_missing",
      message: dbxMcp.lastError?.message ?? "dbx-mcp was not found.",
      nextStep: NEXT_STEP_DBX_MISSING,
      ...(dbxMcp.lastError?.code ? { upstreamCode: dbxMcp.lastError.code } : {}),
    });
  }
  if (overview.connections.length === 0 && dbxMcp.state !== "ready") {
    return failureResult(tool, {
      code: "dbx_mcp_unavailable",
      message: dbxMcp.lastError?.message ?? `dbx-mcp is not ready (state: ${dbxMcp.state}).`,
      nextStep: NEXT_STEP_DBX_MISSING,
      ...(dbxMcp.lastError?.code ? { upstreamCode: dbxMcp.lastError.code } : {}),
    });
  }
  return null;
}

/**
 * Loads the overview (read-only) and resolves the requested connection by id or name.
 * Duplicate names return every candidate; unsupported engines get an explicit error.
 */
export async function lookupConnection(
  api: ObservatoryApi,
  tool: string,
  reference: string,
): Promise<ConnectionLookup> {
  const overview = await api.overview();
  const blocked = dbxMcpFailure(tool, overview);
  if (blocked) return { ok: false, result: blocked };

  const resolution = resolveConnection(overview.connections, reference);
  if (resolution.kind === "ambiguous") {
    return {
      ok: false,
      result: failureResult(tool, {
        code: "connection_ambiguous",
        message: `"${reference}" matches ${resolution.candidates.length} connections with the same name. The tool will not pick one automatically.`,
        nextStep: NEXT_STEP_CONNECTION_AMBIGUOUS,
        candidates: resolution.candidates,
      }),
    };
  }
  if (resolution.kind === "not_found") {
    return {
      ok: false,
      result: failureResult(tool, {
        code: "connection_not_found",
        message: `No DBX connection has id or name "${reference}".`,
        nextStep: NEXT_STEP_CONNECTION_NOT_FOUND,
        availableConnections: resolution.availableConnections,
      }),
    };
  }

  const connection = resolution.connection;
  if (!connection.supported || connection.engine === null) {
    return {
      ok: false,
      result: failureResult(tool, {
        code: "connection_unsupported",
        message: `Connection "${connection.name}" uses db_type "${connection.dbType}", which this plugin does not collect.`,
        nextStep:
          "Only PostgreSQL, MySQL and MariaDB connections are collected. For other database types, ask the user to use their own DBX tools instead.",
        connection: toConnectionCandidate(connection),
      }),
    };
  }
  return { ok: true, overview, connection };
}

/** Data tools require the connection to be enabled unless it already has stored samples. */
export function connectionNotEnabledFailure(tool: string, connection: ConnectionSummary): ToolFailureResult {
  return failureResult(tool, {
    code: "connection_not_enabled",
    message: `Connection "${connection.name}" (${connection.id}) is not enabled in DBX Observatory and has no stored samples yet.`,
    nextStep: NEXT_STEP_CONNECTION_NOT_ENABLED,
    connection: toConnectionCandidate(connection),
  });
}

export function connectionCandidate(connection: ConnectionSummary): ConnectionCandidate {
  return toConnectionCandidate(connection);
}
