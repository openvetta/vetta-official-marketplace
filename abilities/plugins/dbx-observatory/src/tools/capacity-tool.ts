import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import type { TableCapacityEntry } from "../../service/src/contract";
import type { ObservatoryApi } from "../domain/observatory-client";
import { toPublicConnection } from "./connection-resolver";
import { connectionNotEnabledFailure, lookupConnection } from "./connection-lookup";
import { describeFreshness, type Freshness } from "./freshness";
import {
  findUnknownKeys,
  isRecord,
  readIntegerInRange,
  readOptionalString,
  readRequiredString,
} from "./input-parameters";
import { resolveMaxOutputChars, resolveNow, type ObservatoryToolOptions } from "./tool-options";
import { invalidArgument, successResult, type ToolResult } from "./tool-result";
import { runReadTool } from "./tool-runner";

const TOOL = "dbx_observatory_capacity";
const ALLOWED_KEYS = ["connection", "database", "limit"] as const;
const MAX_LIMIT = 100;
const MAX_DATABASE_NAME_CHARS = 128;
const MAX_DATABASES = 50;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

interface CapacityInput {
  connection: string;
  database?: string;
  limit?: number;
}

function publicTable(table: TableCapacityEntry): Record<string, unknown> {
  return {
    database: table.database,
    schema: table.schema,
    table: table.table,
    totalBytes: table.totalBytes,
    tableBytes: table.tableBytes,
    indexBytes: table.indexBytes,
    freeBytes: table.freeBytes,
    estimatedRows: table.estimatedRows,
    deadTuples: table.deadTuples,
    deadTupleRatio: table.deadTupleRatio,
    capturedAt: table.capturedAt,
  };
}

export function registerCapacityTool(
  ctx: PluginContext,
  api: ObservatoryApi,
  options: ObservatoryToolOptions = {},
): Disposable {
  const nowFn = resolveNow(options);
  const maxChars = resolveMaxOutputChars(options);

  return ctx.agent.registerTool<CapacityInput>({
    id: "dbx-observatory-capacity",
    name: TOOL,
    label: "%tool.capacity.label%",
    description:
      "Read database and table sizes, estimated rows and dead tuples for a DBX MySQL/PostgreSQL connection from stored DBX Observatory captures. Read-only: never changes settings or triggers collection. For PostgreSQL you may pass database to list that database's tables; the local service may then query table statistics once and caches the result for 1 hour. Accepts a connection id or name; duplicate names return candidates. Do NOT use to query business data — those belong to the user's own DBX MCP tools (mcp_dbx_*) and need their consent.",
    parameters: {
      type: "object",
      properties: {
        connection: {
          type: "string",
          description: "Connection id or name. Duplicate names return a candidate list instead of guessing.",
        },
        database: {
          type: "string",
          description: "PostgreSQL only: database whose tables to list. The service may query statistics once and caches the result for 1 hour. Omit for MySQL/MariaDB (instance-wide).",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: MAX_LIMIT,
          description: `Maximum number of table rows to return (1-${MAX_LIMIT}, default 25).`,
        },
      },
      required: ["connection"],
      additionalProperties: false,
    },
    scope_use: ["conversation", "project"],
    timeoutMs: 60_000,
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
        const databaseResult = readOptionalString(raw, "database", MAX_DATABASE_NAME_CHARS);
        if (!databaseResult.ok) {
          return invalidArgument(TOOL, databaseResult.issue.field, databaseResult.issue.message, "Pass a database name or omit it.");
        }
        if (databaseResult.value !== undefined && CONTROL_CHARS.test(databaseResult.value)) {
          return invalidArgument(
            TOOL,
            "database",
            "database contains control characters.",
            "Pass a plain PostgreSQL database name, or omit database.",
          );
        }
        const limitResult = readIntegerInRange(raw, "limit", { min: 1, max: MAX_LIMIT, defaultValue: 25 });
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
        if (databaseResult.value !== undefined && connection.engine !== "postgres") {
          return invalidArgument(
            TOOL,
            "database",
            "database can only be specified for PostgreSQL connections; MySQL/MariaDB table capacity is instance-wide.",
            "Omit database for MySQL/MariaDB, or call the tool again with a PostgreSQL connection.",
          );
        }

        const response = await api.capacity({
          connectionId: connection.id,
          ...(databaseResult.value !== undefined ? { database: databaseResult.value } : {}),
        });
        const freshness: Freshness = describeFreshness(response.capturedAt, now, overview.sampling, "capacity capture", "capacity");
        const databases = response.databases.slice(0, MAX_DATABASES).map((entry) => ({
          database: entry.database,
          sizeBytes: entry.sizeBytes,
          capturedAt: entry.capturedAt,
        }));
        const tables = response.tables.slice(0, limitResult.value).map(publicTable);

        let dataStatus: "ok" | "not_collected_yet" | "no_tables" | "tables_not_requested" = "ok";
        if (response.capturedAt === null) dataStatus = "not_collected_yet";
        else if (tables.length === 0) {
          dataStatus =
            connection.engine === "postgres" && databaseResult.value === undefined && response.tablesDatabase === null
              ? "tables_not_requested"
              : "no_tables";
        }

        const warnings: string[] = [];
        if (freshness.status === "stale" && freshness.note) warnings.push(freshness.note);
        if (!connection.enabled) {
          warnings.push("This connection is disabled in DBX Observatory; the returned capture is from earlier collection.");
        }
        if (response.databases.length > MAX_DATABASES) {
          warnings.push(`Only the first ${MAX_DATABASES} databases are listed; totalSizeBytes still covers all accessible databases.`);
        }

        const status =
          dataStatus === "not_collected_yet"
            ? "not_collected_yet"
            : freshness.status === "stale"
              ? "stale_data"
              : "ok";
        const nextStep =
          dataStatus === "not_collected_yet"
            ? "Ask the user to enable the connection in the DBX Observatory workspace view and wait for a collection round; this tool cannot trigger collection."
            : dataStatus === "tables_not_requested"
              ? "Pass database (one of data.databases) to list PostgreSQL tables; the service may query table statistics once and caches the result for 1 hour."
              : freshness.status === "stale"
                ? "Collection appears to have stopped; ask the user to check the DBX Observatory workspace view and whether Vetta was closed."
                : undefined;

        return successResult(
          TOOL,
          {
            connection: toPublicConnection(connection),
            capturedAt: response.capturedAt,
            now,
            freshness,
            dataStatus,
            totalSizeBytes: response.totalSizeBytes,
            databases,
            databasesTruncated: response.databases.length > MAX_DATABASES,
            tablesDatabase: response.tablesDatabase,
            totalTables: response.tables.length,
            returnedTables: tables.length,
            tables,
            limitations: response.limitations,
            externalTextFields: [
              "connection.name",
              "connection.database",
              "connection.lastError.message",
              "databases[].database",
              "tables[].database",
              "tables[].schema",
              "tables[].table",
              "limitations[].message",
            ],
          },
          { status, ...(nextStep ? { nextStep } : {}), warnings },
        );
      }),
  });
}
