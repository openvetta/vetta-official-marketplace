import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import {
  METRIC_KEYS,
  type AlertEntry,
  type ConnectionSummary,
  type MetricSample,
  type OverviewResponse,
} from "../../service/src/contract";
import type { ObservatoryApi } from "../domain/observatory-client";
import { resolveConnection, toPublicConnection } from "./connection-resolver";
import { describeFreshness, type Freshness } from "./freshness";
import { findUnknownKeys, isRecord, readOptionalString } from "./input-parameters";
import { resolveMaxOutputChars, resolveNow, type ObservatoryToolOptions } from "./tool-options";
import {
  failureResult,
  invalidArgument,
  NEXT_STEP_CONNECTION_AMBIGUOUS,
  NEXT_STEP_CONNECTION_NOT_FOUND,
  NEXT_STEP_DBX_MISSING,
  NEXT_STEP_SERVICE_UNAVAILABLE,
  successResult,
  type ToolResult,
} from "./tool-result";
import { runReadTool } from "./tool-runner";

const TOOL = "dbx_observatory_overview";
const ALLOWED_KEYS = ["connection"] as const;

interface OverviewInput {
  connection?: string;
}

function connectionEntry(
  connection: ConnectionSummary,
  overview: OverviewResponse,
  now: number,
): Record<string, unknown> {
  const sample: MetricSample | null | undefined = overview.latestSamples[connection.id];
  const limitations = overview.limitations[connection.id] ?? [];
  const replication = overview.replication[connection.id] ?? { state: "unknown", lagSec: null };
  const freshness: Freshness = describeFreshness(connection.lastSampleAt, now, overview.sampling, "sample", "metrics");
  return {
    ...toPublicConnection(connection),
    freshness,
    latestSampleAt: sample?.timestamp ?? null,
    latestMetrics: sample ? sample.values : null,
    missingMetrics: sample ? METRIC_KEYS.filter((key) => sample.values[key] === null) : null,
    limitations,
    replication,
    activeAlerts: overview.alerts
      .filter((alert) => alert.connectionId === connection.id && alert.state === "firing")
      .map(publicAlert),
  };
}

function publicAlert(alert: AlertEntry): Record<string, unknown> {
  return {
    id: alert.id,
    connectionId: alert.connectionId,
    rule: alert.rule,
    severity: alert.severity,
    state: alert.state,
    metric: alert.metric,
    value: alert.value,
    threshold: alert.threshold,
    triggeredAt: alert.triggeredAt,
    updatedAt: alert.updatedAt,
  };
}

export function registerOverviewTool(
  ctx: PluginContext,
  api: ObservatoryApi,
  options: ObservatoryToolOptions = {},
): Disposable {
  const nowFn = resolveNow(options);
  const maxChars = resolveMaxOutputChars(options);

  return ctx.agent.registerTool<OverviewInput>({
    id: "dbx-observatory-overview",
    name: TOOL,
    label: "%tool.overview.label%",
    description:
      "Read the latest DBX Observatory snapshot without touching any database: each DBX MySQL/PostgreSQL connection's status, latest metrics (missing values are null), active alerts, capability limitations, replication state and last collection time. Use when the user asks about database health, which DBX connections are watched, or where to start investigating a slow or full database. Read-only: never triggers collection or changes settings. Accepts a connection id or name; duplicate names return candidates. Do NOT use for live SQL or business data queries — those belong to the user's own DBX MCP tools (mcp_dbx_*) and need their consent.",
    parameters: {
      type: "object",
      properties: {
        connection: {
          type: "string",
          description: "Optional connection id or name to focus on one connection. Omit to list every DBX connection.",
        },
      },
      additionalProperties: false,
    },
    scope_use: ["conversation", "project"],
    timeoutMs: 30_000,
    handler: async ({ trigger: { input } }) =>
      runReadTool(TOOL, maxChars, async (): Promise<ToolResult> => {
        const now = nowFn();
        const raw: unknown = input ?? {};
        if (!isRecord(raw)) return invalidArgument(TOOL, "input", "Input must be an object.", "Call the tool with an object payload.");
        const unknown = findUnknownKeys(raw, ALLOWED_KEYS);
        if (unknown.length > 0) {
          return invalidArgument(TOOL, unknown[0]!, `Unknown parameter "${unknown[0]}".`, "Only pass the documented parameters.");
        }
        const refResult = readOptionalString(raw, "connection", 200);
        if (!refResult.ok) {
          return invalidArgument(TOOL, refResult.issue.field, refResult.issue.message, "Pass a connection id or name, or omit connection.");
        }

        const overview = await api.overview();
        const dbxMcp = {
          state: overview.dbxMcp.state,
          version: overview.dbxMcp.version,
          lastError: overview.dbxMcp.lastError,
        };
        const sampling = overview.sampling;

        const missing = overview.dbxMcp.state === "missing";

        let selected = overview.connections;
        if (!missing && refResult.value !== undefined) {
          const resolution = resolveConnection(overview.connections, refResult.value);
          if (resolution.kind === "ambiguous") {
            return failureResult(TOOL, {
              code: "connection_ambiguous",
              message: `"${refResult.value}" matches ${resolution.candidates.length} connections with the same name. The tool will not pick one automatically.`,
              nextStep: NEXT_STEP_CONNECTION_AMBIGUOUS,
              candidates: resolution.candidates,
            });
          }
          if (resolution.kind === "not_found") {
            return failureResult(TOOL, {
              code: "connection_not_found",
              message: `No DBX connection has id or name "${refResult.value}".`,
              nextStep: NEXT_STEP_CONNECTION_NOT_FOUND,
              availableConnections: resolution.availableConnections,
            });
          }
          selected = [resolution.connection];
        }

        const selectedIds = new Set(selected.map((connection) => connection.id));
        const alerts = missing
          ? []
          : overview.alerts
              .filter((alert) => alert.state === "firing" && selectedIds.has(alert.connectionId))
              .map(publicAlert);
        const connections: Array<Record<string, unknown>> = missing
          ? []
          : selected.map((connection) => connectionEntry(connection, overview, now));

        const warnings: string[] = [];
        if (overview.dbxMcp.state !== "ready" && !missing) {
          warnings.push(`dbx-mcp is not ready (state: ${overview.dbxMcp.state}); connection data may be incomplete.`);
        }
        if (sampling.lastRoundAt === null && !missing) {
          warnings.push("No collection round has completed yet; stored metrics may be empty.");
        }
        for (const connection of connections) {
          const freshness = connection.freshness as Freshness;
          if (freshness.status === "stale" && freshness.note) warnings.push(`${String(connection.name)}: ${freshness.note}`);
        }

        const data: Record<string, unknown> = {
          generatedAt: overview.generatedAt,
          now,
          dbxMcp,
          sampling,
          connections,
          alerts,
          externalTextFields: [
            "connections[].name",
            "connections[].database",
            "connections[].lastError.message",
            "connections[].limitations[].message",
            "alerts[]",
          ],
        };

        if (missing) {
          return successResult(TOOL, data, {
            status: "dbx_mcp_missing",
            nextStep: NEXT_STEP_DBX_MISSING,
            warnings,
          });
        }
        if (overview.dbxMcp.state !== "ready") {
          return successResult(TOOL, data, {
            status: `dbx_mcp_${overview.dbxMcp.state}`,
            nextStep: NEXT_STEP_SERVICE_UNAVAILABLE,
            warnings,
          });
        }
        return successResult(TOOL, data, { status: "ok", warnings });
      }),
  });
}

