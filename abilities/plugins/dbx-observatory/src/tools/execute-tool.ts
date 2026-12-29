import type { Disposable } from "@vetta-org/plugin-sdk";
import { MAX_QUERY_TIMEOUT_SEC } from "../../service/src/contract";
import type { WriteDecision, WriteRequest } from "../domain/approval-gate";
import { assessSql } from "../domain/sql-text";
import type { ExecutePayload } from "../domain/tool-payload";
import { connectionLabel, lookupConnection } from "./connection-lookup";
import { previewResult } from "./result-preview";
import { DATA_NOTICE, TOOL_NAMES, TOOL_SCOPES, type ToolContext } from "./tool-context";
import { failure, failureFrom } from "./tool-failure";

export interface ExecuteInput {
  connection: string;
  sql: string;
  reason: string;
  database?: string;
  timeout_sec?: number;
}

/** Waits for the card; also tells a user who is looking at another app. */
async function askUser({ ctx, gate }: ToolContext, request: WriteRequest): Promise<WriteDecision> {
  const notification = document.hasFocus()
    ? undefined
    : ctx.ui.notify({
        title: ctx.i18n.t("write.notice.title"),
        message: ctx.i18n.t("write.notice.message", { name: request.connection.name }),
        variant: "warning",
        durationMs: 0,
        system: true,
      });
  try {
    return await gate.ask(request);
  } finally {
    notification?.close();
  }
}

export function registerExecuteTool(context: ToolContext): Disposable {
  const { ctx, api, gate } = context;
  return ctx.agent.registerTool<ExecuteInput>({
    id: "dbx-execute",
    name: TOOL_NAMES.execute,
    label: "%tool.execute.label%",
    description:
      "Change data or structure on one of the user's DBX connections: INSERT, UPDATE, DELETE, DDL, or a script of several statements. The user gets a card with the SQL and approves, edits or rejects it, so call this directly instead of asking for permission in text first. Look at the affected rows with dbx_query beforehand and keep the WHERE clause narrow. A script stops at the first failing statement and the earlier ones stay applied. Never repeat a write whose outcome is unknown without checking the data. Use dbx_query for reads.",
    parameters: {
      type: "object",
      properties: {
        connection: { type: "string", description: "DBX connection id or name." },
        sql: { type: "string", description: "The statement or script to run, formatted so the user can review it." },
        reason: { type: "string", description: "One short sentence in the user's language: what this changes and why." },
        database: { type: "string", description: "Database name. Omit to use the connection's default." },
        timeout_sec: { type: "integer", minimum: 1, maximum: MAX_QUERY_TIMEOUT_SEC, description: "Timeout in seconds (default 60)." },
      },
      required: ["connection", "sql", "reason"],
      additionalProperties: false,
    },
    scope_use: TOOL_SCOPES,
    // No timeoutMs: the user may take as long as they need to review the SQL.
    handler: async ({ trigger: { input, toolCallId } }) => {
      try {
        const found = await lookupConnection(api, input.connection);
        if (!found.ok) return JSON.stringify(found);
        const { connection } = found;
        const database = input.database ?? connection.database;
        const risks = assessSql(input.sql);
        const request: WriteRequest = { callId: toolCallId, connection, database, sql: input.sql, reason: input.reason, risks };
        const { autoRunConnectionIds } = await api.settings();
        let sql = input.sql;
        if (risks.length === 0 && autoRunConnectionIds.includes(connection.id)) gate.begin(request);
        else {
          const decision = await askUser(context, request);
          if (decision.kind === "rejected") {
            return JSON.stringify(
              failure("rejected_by_user", "The user rejected this change. Nothing ran.", "Ask what they want instead. Do not submit the same SQL again."),
            );
          }
          if (decision.kind === "cancelled") {
            return JSON.stringify(failure("cancelled", "The request was cancelled. Nothing ran.", "Wait for the user."));
          }
          sql = decision.sql;
        }
        const { statements } = await api.execute({
          connectionId: connection.id,
          sql,
          database: input.database,
          timeoutSec: input.timeout_sec,
        });
        const failedAt = statements.findIndex((statement) => statement.error !== null);
        const editedByUser = sql !== input.sql;
        const payload: ExecutePayload = {
          ok: failedAt < 0,
          connection: connectionLabel(connection),
          database,
          executedSql: sql,
          editedByUser,
          statements: statements.map((statement) => previewResult(statement, 4_000)),
          note: [
            failedAt > 0
              ? `Statement ${failedAt + 1} failed. The ${failedAt} before it ran, and unless the script used a transaction their changes are still applied. Do not rerun the whole script.`
              : "",
            editedByUser ? "The user edited the SQL before running it; executedSql is what ran." : "",
            DATA_NOTICE,
          ].filter(Boolean).join(" "),
        };
        return JSON.stringify(payload);
      } catch (error) {
        return JSON.stringify(failureFrom(error));
      } finally {
        gate.finish(toolCallId);
      }
    },
  });
}
