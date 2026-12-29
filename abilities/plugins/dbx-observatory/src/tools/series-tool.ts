import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import {
  METRIC_KEYS,
  type MetricKey,
  type SeriesResponse,
} from "../../service/src/contract";
import type { ObservatoryApi } from "../domain/observatory-client";
import { toPublicConnection } from "./connection-resolver";
import { connectionNotEnabledFailure, lookupConnection } from "./connection-lookup";
import { describeFreshness, type Freshness } from "./freshness";
import {
  findUnknownKeys,
  isRecord,
  readOptionalIntegerInRange,
  readRequiredString,
} from "./input-parameters";
import { downsampleSeries, summarizeSeries } from "./series-summary";
import { MAX_STEP_SEC, MIN_STEP_SEC, resolveTimeRange } from "./time-range";
import { resolveMaxOutputChars, resolveNow, type ObservatoryToolOptions } from "./tool-options";
import { invalidArgument, successResult, type ToolResult } from "./tool-result";
import { runReadTool } from "./tool-runner";

const TOOL = "dbx_observatory_series";
const ALLOWED_KEYS = ["connection", "metrics", "from", "to", "stepSec"] as const;
const MAX_METRICS = 4;
const MAX_POINTS_PER_METRIC = 60;

interface SeriesInput {
  connection: string;
  metrics: MetricKey[];
  from?: string | number;
  to?: string | number;
  stepSec?: number;
}

function parseMetrics(input: Record<string, unknown>):
  | { ok: true; value: MetricKey[] }
  | { ok: false; field: string; message: string } {
  const raw = input.metrics;
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, field: "metrics", message: "metrics must be a non-empty array of metric names." };
  }
  if (raw.length > MAX_METRICS) {
    return {
      ok: false,
      field: "metrics",
      message: `metrics accepts at most ${MAX_METRICS} metric names per call (received ${raw.length}).`,
    };
  }
  const known = new Set<string>(METRIC_KEYS);
  const seen = new Set<string>();
  const result: MetricKey[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || !known.has(item)) {
      return {
        ok: false,
        field: "metrics",
        message: `Unknown metric "${String(item)}". Allowed metrics: ${METRIC_KEYS.join(", ")}.`,
      };
    }
    if (seen.has(item)) {
      return { ok: false, field: "metrics", message: `Duplicate metric "${item}" in metrics.` };
    }
    seen.add(item);
    result.push(item as MetricKey);
  }
  return { ok: true, value: result };
}

function seriesEntry(
  response: SeriesResponse,
  metric: MetricKey,
  relatedLimitations: Array<{ code: string; message: string; affectedMetrics: readonly MetricKey[] }>,
  stale: boolean,
): Record<string, unknown> {
  const summary = summarizeSeries(response.points);
  const downsampled = downsampleSeries(response.points, MAX_POINTS_PER_METRIC);
  const gaps = response.gaps.map((gap) => ({
    from: gap.from,
    to: gap.to,
    durationSec: Math.round((gap.to - gap.from) / 1000),
  }));
  let dataStatus: "ok" | "no_points" | "all_null" = "ok";
  let missingReason: string | null = null;
  if (response.points.length === 0) {
    dataStatus = "no_points";
    missingReason = "No samples exist in this range for this metric (collection gap or never collected).";
  } else if (summary.nonNullCount === 0) {
    dataStatus = "all_null";
    missingReason =
      "Every sampled value in this range is null because the metric could not be collected; see relatedLimitations.";
  }
  return {
    metric,
    stepSec: response.stepSec,
    dataStatus,
    missingReason,
    stale,
    summary,
    gaps,
    hasGaps: gaps.length > 0,
    sampled: downsampled.sampled,
    originalPointCount: downsampled.originalPointCount,
    points: downsampled.points,
    relatedLimitations,
  };
}

export function registerSeriesTool(
  ctx: PluginContext,
  api: ObservatoryApi,
  options: ObservatoryToolOptions = {},
): Disposable {
  const nowFn = resolveNow(options);
  const maxChars = resolveMaxOutputChars(options);

  return ctx.agent.registerTool<SeriesInput>({
    id: "dbx-observatory-series",
    name: TOOL,
    label: "%tool.series.label%",
    description:
      "Read stored metric history for one or more metrics of a DBX MySQL/PostgreSQL connection from the DBX Observatory service. Returns a per-metric summary (latest, min, max, average, change, gaps) and bounded sampled points. Missing values stay null, and stale data or collection gaps are flagged explicitly. Read-only: never triggers collection, changes settings or runs SQL. Accepts a connection id or name; duplicate names return candidates. Do NOT use for live SQL or business data queries — those belong to the user's own DBX MCP tools (mcp_dbx_*) and need their consent.",
    parameters: {
      type: "object",
      properties: {
        connection: {
          type: "string",
          description: "Connection id or name. Duplicate names return a candidate list instead of guessing.",
        },
        metrics: {
          type: "array",
          items: { type: "string", enum: [...METRIC_KEYS] },
          minItems: 1,
          maxItems: MAX_METRICS,
          description: `Metric names to read (1-${MAX_METRICS}, no duplicates). Allowed: ${METRIC_KEYS.join(", ")}.`,
        },
        from: {
          anyOf: [{ type: "string" }, { type: "number" }],
          description: "Range start, inclusive: ISO 8601 timestamp or epoch milliseconds. Defaults to 6 hours before to. Range must be 60s to 30 days and within 365 days.",
        },
        to: {
          anyOf: [{ type: "string" }, { type: "number" }],
          description: "Range end, exclusive: ISO 8601 timestamp or epoch milliseconds. Defaults to now.",
        },
        stepSec: {
          type: "integer",
          minimum: MIN_STEP_SEC,
          maximum: MAX_STEP_SEC,
          description: `Bucket width in seconds (${MIN_STEP_SEC}-${MAX_STEP_SEC}). Omit to let the service pick its default.`,
        },
      },
      required: ["connection", "metrics"],
      additionalProperties: false,
    },
    scope_use: ["conversation", "project"],
    timeoutMs: 45_000,
    handler: async ({ trigger: { input } }) =>
      runReadTool(TOOL, maxChars, async (): Promise<ToolResult> => {
        const now = nowFn();
        const raw: unknown = input ?? {};
        if (!isRecord(raw)) return invalidArgument(TOOL, "input", "Input must be an object.", "Call the tool with an object payload.");
        const unknown = findUnknownKeys(raw, ALLOWED_KEYS);
        if (unknown.length > 0) {
          return invalidArgument(TOOL, unknown[0]!, `Unknown parameter "${unknown[0]}".`, "Only pass the documented parameters.");
        }
        const refResult = readRequiredString(raw, "connection", 200);
        if (!refResult.ok) {
          return invalidArgument(TOOL, refResult.issue.field, refResult.issue.message, "Pass a connection id or name.");
        }
        const metricsResult = parseMetrics(raw);
        if (!metricsResult.ok) {
          return invalidArgument(TOOL, metricsResult.field, metricsResult.message, "Pass 1-4 metric names from the allowed list.", {
            allowedValues: METRIC_KEYS,
          });
        }
        const metrics = metricsResult.value;
        const rangeResult = resolveTimeRange(raw, now);
        if (!rangeResult.ok) {
          return invalidArgument(
            TOOL,
            rangeResult.field,
            rangeResult.message,
            "Adjust from/to so the range is at least 60 seconds, at most 30 days, ends no later than now and starts within 365 days.",
          );
        }
        const stepResult = readOptionalIntegerInRange(raw, "stepSec", { min: MIN_STEP_SEC, max: MAX_STEP_SEC });
        if (!stepResult.ok) {
          return invalidArgument(
            TOOL,
            stepResult.issue.field,
            stepResult.issue.message,
            `Use an integer stepSec between ${MIN_STEP_SEC} and ${MAX_STEP_SEC}, or omit it.`,
          );
        }

        const lookup = await lookupConnection(api, TOOL, refResult.value);
        if (!lookup.ok) return lookup.result;
        const { overview, connection } = lookup;
        if (!connection.enabled && connection.lastSampleAt === null) {
          return connectionNotEnabledFailure(TOOL, connection);
        }

        const responses = await Promise.all(
          metrics.map((metric) =>
            api.series({
              connectionId: connection.id,
              metric,
              from: rangeResult.from,
              to: rangeResult.to,
              ...(stepResult.value !== undefined ? { stepSec: stepResult.value } : {}),
            }),
          ),
        );

        const freshness: Freshness = describeFreshness(connection.lastSampleAt, now, overview.sampling, "sample", "metrics");
        const stale = freshness.status === "stale";
        const connectionLimitations = overview.limitations[connection.id] ?? [];
        const relevantLimitations = connectionLimitations.filter(
          (limitation) =>
            limitation.affectedMetrics.length === 0 ||
            limitation.affectedMetrics.some((metric) => metrics.includes(metric)),
        );
        const series = responses.map((response, index) => {
          const metric = metrics[index]!;
          const relatedLimitations = connectionLimitations.filter((limitation) =>
            limitation.affectedMetrics.includes(metric),
          );
          return seriesEntry(response, metric, relatedLimitations, stale);
        });

        const warnings: string[] = [];
        if (freshness.status === "never_collected") {
          warnings.push("No sample has been stored yet for this connection.");
        } else if (stale && freshness.note) {
          warnings.push(freshness.note);
        }
        if (!connection.enabled) {
          warnings.push("This connection is disabled in DBX Observatory; the returned history is from earlier collection.");
        }
        if (connection.engine !== "postgres" && metrics.includes("tps")) {
          warnings.push("On MySQL/MariaDB, tps counts only explicit commits and rollbacks.");
        }
        for (const entry of series) {
          const gaps = entry.gaps as Array<{ from: number; to: number; durationSec: number }>;
          if (gaps.length > 0) {
            const totalSec = gaps.reduce((sum, gap) => sum + gap.durationSec, 0);
            warnings.push(`${String(entry.metric)}: ${gaps.length} gap(s) without samples totaling ${totalSec}s.`);
          }
          if (entry.dataStatus === "all_null") {
            warnings.push(`${String(entry.metric)}: all values in the range are null (not zero); the metric could not be collected.`);
          } else if (entry.dataStatus === "no_points") {
            warnings.push(`${String(entry.metric)}: no samples in the requested range.`);
          }
        }

        const anyPoints = series.some((entry) => (entry.summary as { pointCount: number }).pointCount > 0);
        const status = !anyPoints ? "no_data" : stale ? "stale_data" : "ok";
        const nextStep =
          status === "no_data"
            ? "Wait for a collection round or ask the user to enable the connection in the DBX Observatory workspace view; this tool cannot trigger collection."
            : status === "stale_data"
              ? "Collection appears to have stopped; ask the user to check the DBX Observatory workspace view and whether Vetta was closed."
              : undefined;

        return successResult(
          TOOL,
          {
            connection: toPublicConnection(connection),
            range: { from: rangeResult.from, to: rangeResult.to, spanSec: Math.round((rangeResult.to - rangeResult.from) / 1000) },
            now,
            freshness,
            limitations: relevantLimitations,
            series,
            externalTextFields: [
              "connection.name",
              "connection.database",
              "connection.lastError.message",
              "limitations[].message",
              "series[].relatedLimitations[].message",
            ],
          },
          { status, ...(nextStep ? { nextStep } : {}), warnings },
        );
      }),
  });
}
