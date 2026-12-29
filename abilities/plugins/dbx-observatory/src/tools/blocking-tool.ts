import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import type { BlockingEntry } from "../../service/src/contract";
import type { ObservatoryApi } from "../domain/observatory-client";
import { assessBlocking } from "./blocking-assessment";
import { toPublicConnection } from "./connection-resolver";
import { connectionNotEnabledFailure, lookupConnection } from "./connection-lookup";
import { findUnknownKeys, isRecord, readIntegerInRange, readRequiredString } from "./input-parameters";
import { resolveMaxOutputChars, resolveNow, type ObservatoryToolOptions } from "./tool-options";
import { invalidArgument, successResult, type ToolResult } from "./tool-result";
import { runReadTool } from "./tool-runner";

const TOOL = "dbx_observatory_blocking";
const ALLOWED_KEYS = ["connection", "limit"] as const;
const MAX_LIMIT = 50;

interface BlockingInput {
  connection: string;
  limit?: number;
}

function publicEntry(entry: BlockingEntry): Record<string, unknown> {
  return {
    waitingSessionId: entry.waitingSessionId,
    blockingSessionIds: entry.blockingSessionIds,
    waitSec: entry.waitSec,
    blockingTxSec: entry.blockingTxSec,
    database: entry.database,
    table: entry.table,
    capturedAt: entry.capturedAt,
  };
}

export function registerBlockingTool(
  ctx: PluginContext,
  api: ObservatoryApi,
  options: ObservatoryToolOptions = {},
): Disposable {
  const nowFn = resolveNow(options);
  const maxChars = resolveMaxOutputChars(options);

  return ctx.agent.registerTool<BlockingInput>({
    id: "dbx-observatory-blocking",
    name: TOOL,
    label: "%tool.blocking.label%",
    description:
      "Read the latest stored lock-blocking capture for a DBX MySQL/PostgreSQL connection: waiting sessions, the sessions blocking them, wait time and blocking transaction age. Snapshots are only captured when lock waits are seen, so an old or missing snapshot is usually not current blocking; the result states whether it is current using the latest lock_waiters metric and its sample time. Read-only stored results; never triggers collection, kills sessions or runs SQL. Accepts a connection id or name; duplicate names return candidates. Do NOT use to terminate sessions or query business data — session termination and raw queries belong to the user's own DBX tools.",
    parameters: {
      type: "object",
      properties: {
        connection: {
          type: "string",
          description: "Connection id or name. Duplicate names return a candidate list instead of guessing.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: MAX_LIMIT,
          description: `Maximum number of blocking entries to return (1-${MAX_LIMIT}, default 20).`,
        },
      },
      required: ["connection"],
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
        const refResult = readRequiredString(raw, "connection", 200);
        if (!refResult.ok) {
          return invalidArgument(TOOL, refResult.issue.field, refResult.issue.message, "Pass a connection id or name.");
        }
        const limitResult = readIntegerInRange(raw, "limit", { min: 1, max: MAX_LIMIT, defaultValue: 20 });
        if (!limitResult.ok) {
          return invalidArgument(
            TOOL,
            limitResult.issue.field,
            limitResult.issue.message,
            `Use an integer limit between 1 and ${MAX_LIMIT}.`,
          );
        }

        const lookup = await lookupConnection(api, TOOL, refResult.value);
        if (!lookup.ok) return lookup.result;
        const { overview, connection } = lookup;
        if (!connection.enabled && connection.lastSampleAt === null) {
          return connectionNotEnabledFailure(TOOL, connection);
        }

        const response = await api.blocking(connection.id);
        const assessment = assessBlocking(connection, overview, response.capturedAt, now);
        const sorted = [...response.entries].sort((a, b) => {
          const waitA = a.waitSec ?? Number.NEGATIVE_INFINITY;
          const waitB = b.waitSec ?? Number.NEGATIVE_INFINITY;
          return waitB - waitA;
        });
        const entries = sorted.slice(0, limitResult.value).map(publicEntry);

        let dataStatus: "ok" | "not_collected_yet" | "no_blockers" = "ok";
        if (response.capturedAt === null) dataStatus = "not_collected_yet";
        else if (entries.length === 0) dataStatus = "no_blockers";

        const warnings: string[] = [];
        if (!connection.enabled) {
          warnings.push("This connection is disabled in DBX Observatory; the returned capture is from earlier collection.");
        }
        if (assessment.state !== "active_wait") {
          warnings.push(assessment.message);
        }

        const nextStep =
          assessment.state === "indeterminate"
            ? assessment.metricFreshness.status === "never_collected"
              ? "Wait for a collection round or ask the user to enable the connection in the DBX Observatory workspace view; this tool cannot trigger collection."
              : assessment.metricFreshness.status === "stale"
                ? "Collection appears to have stopped; ask the user to check the DBX Observatory workspace view and whether Vetta was closed."
                : "Lock wait metrics are unavailable for this connection; see the listed limitations and do not assume there are no blockers."
            : assessment.state === "active_wait_without_details"
              ? "Lock waiters are present in the latest metric sample, but this round captured no blocking details. Tell the user sessions are waiting on locks and that the stored entries are older records, not the current blocking chain; suggest they open the DBX Observatory workspace view, run Sample now or wait for the next round, and check the database's session list in DBX for the current blockers."
              : undefined;

        return successResult(
          TOOL,
          {
            connection: toPublicConnection(connection),
            capturedAt: response.capturedAt,
            captureAgeSec:
              response.capturedAt === null ? null : Math.max(0, Math.round((now - response.capturedAt) / 1000)),
            now,
            assessment,
            dataStatus,
            totalEntries: response.entries.length,
            returnedEntries: entries.length,
            entries,
            limitations: response.limitations,
            externalTextFields: [
              "connection.name",
              "connection.database",
              "connection.lastError.message",
              "entries[].database",
              "entries[].table",
              "limitations[].message",
              "assessment.message",
            ],
          },
          { status: assessment.state, ...(nextStep ? { nextStep } : {}), warnings },
        );
      }),
  });
}
