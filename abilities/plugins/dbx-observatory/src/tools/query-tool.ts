import type { Disposable } from "@vetta-org/plugin-sdk";
import { MAX_QUERY_TIMEOUT_SEC, MAX_ROWS } from "../../service/src/contract";
import type { QueryPayload } from "../domain/tool-payload";
import { connectionLabel, lookupConnection } from "./connection-lookup";
import { previewResult } from "./result-preview";
import { DATA_NOTICE, TOOL_NAMES, TOOL_SCOPES, type ToolContext } from "./tool-context";
import { failureFrom } from "./tool-failure";

export interface QueryInput {
  connection: string;
  sql: string;
  database?: string;
  max_rows?: number;
  timeout_sec?: number;
}

export function registerQueryTool({ ctx, api, results }: ToolContext): Disposable {
  return ctx.agent.registerTool<QueryInput>({
    id: "dbx-query",
    name: TOOL_NAMES.query,
    label: "%tool.query.label%",
    description:
      "Run one read-only SQL statement (SELECT, SHOW, DESCRIBE, EXPLAIN, WITH … SELECT) on one of the user's DBX connections and show the result as an interactive table in the conversation: the user can sort, filter, drag columns, chart it, view the plan and export. Prefer this over any other way of querying when the user wants to see data. You get the first rows; the user sees all of them, so summarize what matters and do not repeat the table. Use dbx_execute for writes.",
    parameters: {
      type: "object",
      properties: {
        connection: { type: "string", description: "DBX connection id or name." },
        sql: { type: "string", description: "One read-only statement, formatted over several lines so it is easy to read." },
        database: { type: "string", description: "Database name. Omit to use the connection's default." },
        max_rows: { type: "integer", minimum: 1, maximum: MAX_ROWS, description: `Rows to load, up to ${MAX_ROWS} (default ${MAX_ROWS}).` },
        timeout_sec: { type: "integer", minimum: 1, maximum: MAX_QUERY_TIMEOUT_SEC, description: "Query timeout in seconds (default 60)." },
      },
      required: ["connection", "sql"],
      additionalProperties: false,
    },
    scope_use: TOOL_SCOPES,
    timeoutMs: (MAX_QUERY_TIMEOUT_SEC + 60) * 1_000,
    handler: async ({ trigger: { input, toolCallId } }) => {
      try {
        const found = await lookupConnection(api, input.connection);
        if (!found.ok) return JSON.stringify(found);
        const result = await api.query({
          connectionId: found.connection.id,
          sql: input.sql,
          database: input.database,
          maxRows: input.max_rows,
          timeoutSec: input.timeout_sec,
        });
        results.set(toolCallId, input.sql, result);
        const preview = previewResult(result);
        const payload: QueryPayload = {
          ok: true,
          connection: connectionLabel(found.connection),
          database: input.database ?? found.connection.database,
          rowCount: result.rows.length,
          note: [
            preview.rows.length < result.rows.length
              ? `You see the first ${preview.rows.length} of ${result.rows.length} loaded rows; the user sees all of them.`
              : "The user sees this result as a table.",
            result.truncated ? "The row limit was reached, so more rows may exist. Do not treat these rows as a total." : "",
            DATA_NOTICE,
          ].filter(Boolean).join(" "),
          result: preview,
        };
        return JSON.stringify(payload);
      } catch (error) {
        return JSON.stringify(failureFrom(error));
      }
    },
  });
}
