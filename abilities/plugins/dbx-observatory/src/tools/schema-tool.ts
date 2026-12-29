import type { Disposable } from "@vetta-org/plugin-sdk";
import type { SchemaResponse } from "../../service/src/contract";
import type { SchemaPayload } from "../domain/tool-payload";
import { connectionLabel, lookupConnection } from "./connection-lookup";
import { DATA_NOTICE, TOOL_NAMES, TOOL_SCOPES, type ToolContext } from "./tool-context";
import { failureFrom } from "./tool-failure";

const MAX_LISTED = 400;

export interface SchemaInput {
  connection: string;
  database?: string;
  schema?: string;
  tables?: string[];
  keyword?: string;
}

function limitList(schema: SchemaResponse): { schema: SchemaResponse; omitted: number } {
  if (schema.kind !== "tables" || schema.tables.length <= MAX_LISTED) return { schema, omitted: 0 };
  return {
    schema: { kind: "tables", tables: schema.tables.slice(0, MAX_LISTED) },
    omitted: schema.tables.length - MAX_LISTED,
  };
}

export function registerSchemaTool({ ctx, api }: ToolContext): Disposable {
  return ctx.agent.registerTool<SchemaInput>({
    id: "dbx-schema",
    name: TOOL_NAMES.schema,
    label: "%tool.schema.label%",
    description:
      "Look at the structure of a database in one of the user's DBX connections. Without tables or keyword it lists tables and views (or databases when the connection has no default one). Pass tables to get their columns, types, keys and defaults; pass keyword to search table and column names. Check the structure before writing SQL instead of guessing names. The user sees an interactive structure card.",
    parameters: {
      type: "object",
      properties: {
        connection: { type: "string", description: "DBX connection id or name." },
        database: { type: "string", description: "Database name. Omit to use the connection's default." },
        schema: { type: "string", description: "Schema name, for engines that have schemas. Omit for the default." },
        tables: { type: "array", items: { type: "string" }, maxItems: 20, description: "Tables to describe in full." },
        keyword: { type: "string", description: "Find tables and columns whose name or comment contains this text." },
      },
      required: ["connection"],
      additionalProperties: false,
    },
    scope_use: TOOL_SCOPES,
    timeoutMs: 180_000,
    handler: async ({ trigger: { input } }) => {
      try {
        const found = await lookupConnection(api, input.connection);
        if (!found.ok) return JSON.stringify(found);
        const { connection: _reference, ...scope } = input;
        const { schema, omitted } = limitList(await api.schema({ connectionId: found.connection.id, ...scope }));
        const payload: SchemaPayload = {
          ok: true,
          connection: connectionLabel(found.connection),
          database: input.database ?? found.connection.database,
          schema,
          note: `${omitted > 0 ? `${omitted} more tables are not listed; use keyword to find them. ` : ""}${DATA_NOTICE}`,
        };
        return JSON.stringify(payload);
      } catch (error) {
        return JSON.stringify(failureFrom(error));
      }
    },
  });
}
