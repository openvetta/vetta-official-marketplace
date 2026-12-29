/**
 * Shared wire contract between the plugin UI and its local host-node service.
 *
 * Keep this file free of Node or browser imports: both sides import it directly.
 */

export const PLUGIN_ID = "dbx-observatory";
export const SERVICE_ID = "dbx";
export const SERVICE_VERSION = "0.2.0";
export const SERVICE_CREDENTIAL_ID = "access";
export const SERVICE_BUNDLE = "dbx-service.cjs";

/** dbx-mcp clamps every call to this many rows. */
export const MAX_ROWS = 1_000;
export const DEFAULT_QUERY_TIMEOUT_SEC = 60;
export const MAX_QUERY_TIMEOUT_SEC = 240;
export const MAX_SQL_CHARS = 100_000;
export const MAX_DESCRIBE_TABLES = 20;

export interface DbxConnection {
  id: string;
  name: string;
  /** Raw db_type reported by DBX, e.g. "postgres". */
  dbType: string;
  host: string | null;
  port: number | null;
  database: string | null;
  groupPath: string[];
}

export interface ResultColumn {
  name: string;
  /** Database type when DBX reports one, e.g. "numeric". */
  type: string | null;
}

/** One statement's outcome. `rows` is empty for statements that return no rows. */
export interface StatementResult {
  columns: ResultColumn[];
  /** Large integers and decimals arrive as strings so no precision is lost. */
  rows: unknown[][];
  affectedRows: number;
  executionMs: number;
  truncated: boolean;
  /** Set when this statement failed; earlier statements of the script stay applied. */
  error: string | null;
}

export interface QueryRequest {
  connectionId: string;
  sql: string;
  database?: string;
  maxRows?: number;
  timeoutSec?: number;
}

export interface ExecuteRequest {
  connectionId: string;
  sql: string;
  database?: string;
  timeoutSec?: number;
}

export interface ExecuteResponse {
  statements: StatementResult[];
}

export interface ExplainRequest {
  connectionId: string;
  sql: string;
  database?: string;
}

export interface PlanNode {
  operation: string;
  relation: string | null;
  detail: string | null;
  /** Estimated total cost including children, when the engine reports one. */
  cost: number | null;
  rows: number | null;
  children: PlanNode[];
}

export interface ExplainResponse {
  fullScan: boolean;
  nodes: PlanNode[];
  warnings: string[];
}

export interface SchemaRequest {
  connectionId: string;
  database?: string;
  schema?: string;
  /** Describe these tables; omit to list tables instead. */
  tables?: string[];
  /** Search table and column names instead of listing. */
  keyword?: string;
}

export interface TableSummary {
  name: string;
  type: string;
  comment: string | null;
}

export interface TableColumn {
  name: string;
  type: string;
  nullable: boolean;
  primaryKey: boolean;
  defaultValue: string | null;
  comment: string | null;
}

export interface TableDetail extends TableSummary {
  columns: TableColumn[];
}

export interface SchemaMatch {
  table: string;
  hit: string;
  comment: string | null;
}

export type SchemaResponse =
  | { kind: "databases"; databases: string[] }
  | { kind: "tables"; tables: TableSummary[] }
  | { kind: "details"; tables: TableDetail[] }
  | { kind: "matches"; matches: SchemaMatch[] };

export interface DbxSettings {
  /** Optional path to dbx-mcp; tried before the built-in search order. */
  dbxMcpPath: string | null;
  /** Connections whose ordinary writes run without asking. High-risk SQL always asks. */
  autoRunConnectionIds: string[];
}

export const DEFAULT_SETTINGS: DbxSettings = { dbxMcpPath: null, autoRunConnectionIds: [] };

export type SettingsUpdate = Partial<DbxSettings>;

export type DbxErrorCode =
  | "dbx_mcp_missing"
  | "dbx_mcp_failed"
  | "read_only"
  | "high_risk_blocked"
  | "connection_denied"
  | "connection_failed"
  | "query_failed"
  | "not_read_only"
  /** A write was sent but no answer came back, so it may or may not have been applied. */
  | "write_outcome_unknown"
  | "invalid_request"
  | "unauthorized"
  | "not_found"
  | "unknown";

export interface ServiceFailure {
  code: DbxErrorCode;
  /** Readable reason with credentials removed. */
  message: string;
  upstreamCode?: string;
}

export interface ServiceErrorResponse {
  error: ServiceFailure;
}

export type DbxMcpState = "not_started" | "starting" | "ready" | "missing" | "error" | "closed";

export interface DbxMcpStatus {
  state: DbxMcpState;
  path: string | null;
  version: string | null;
  lastError: ServiceFailure | null;
}

export interface HealthResponse {
  ok: true;
  service: typeof PLUGIN_ID;
  version: string;
}

export interface ConnectionsResponse {
  connections: DbxConnection[];
  dbxMcp: DbxMcpStatus;
}

/** HTTP routes shared by the service router and the renderer client. */
export const ROUTES = {
  health: { method: "GET", path: "/health" },
  connections: { method: "POST", path: "/api/v2/connections" },
  query: { method: "POST", path: "/api/v2/query" },
  execute: { method: "POST", path: "/api/v2/execute" },
  explain: { method: "POST", path: "/api/v2/explain" },
  schema: { method: "POST", path: "/api/v2/schema" },
  settingsGet: { method: "GET", path: "/api/v2/settings" },
  settingsPut: { method: "PUT", path: "/api/v2/settings" },
} as const;
