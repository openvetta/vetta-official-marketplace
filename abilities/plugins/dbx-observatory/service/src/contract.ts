/**
 * Shared wire contract between the dbx-observatory plugin UI and its local host-node service.
 *
 * Keep this file free of Node or browser imports: both sides import it directly.
 * MetricKey names are shared with service/src/metrics/** and must stay stable.
 */

export const PLUGIN_ID = "dbx-observatory";
export const REMOTE_NAME = "dbx_observatory";
export const SERVICE_ID = "dbx";
export const SERVICE_CREDENTIAL_ID = "access";
export const SERVICE_BUNDLE = "dbx-service.cjs";
export const WORKSPACE_VIEW_ID = "observatory";

export const SUPPORTED_ENGINES = ["postgres", "mysql", "mariadb"] as const;
export type DbEngine = (typeof SUPPORTED_ENGINES)[number];

/** Maps DBX's db_type (and common aliases) to an engine this plugin can collect. */
export function normalizeEngine(dbType: string): DbEngine | null {
  const value = dbType.trim().toLowerCase();
  if (value === "postgres" || value === "postgresql" || value === "pg") return "postgres";
  if (value === "mysql") return "mysql";
  if (value === "mariadb") return "mariadb";
  return null;
}

export function isSupportedEngine(dbType: string): boolean {
  return normalizeEngine(dbType) !== null;
}

/** Fixed metric names. Missing values are always `null`, never 0. */
export const METRIC_KEYS = [
  "response_ms",
  "uptime_sec",
  "connections_used",
  "connections_max",
  "sessions_active",
  "sessions_idle",
  "sessions_idle_in_tx",
  "longest_tx_sec",
  "longest_query_sec",
  "lock_waiters",
  "tps",
  "qps",
  "rollback_ratio",
  "cache_hit_ratio",
  "deadlocks_delta",
  "temp_disk_ratio",
  "total_size_bytes",
  "replication_lag_sec",
] as const;

export type MetricKey = (typeof METRIC_KEYS)[number];
export type MetricValue = number | null;
export type MetricValues = Record<MetricKey, MetricValue>;

export function emptyMetricValues(): MetricValues {
  return Object.fromEntries(METRIC_KEYS.map((key) => [key, null])) as MetricValues;
}

export interface MetricSample {
  /** Epoch milliseconds when the sample was collected. */
  timestamp: number;
  connectionId: string;
  values: MetricValues;
}

export interface DbxConnectionRecord {
  id: string;
  name: string;
  /** Raw db_type reported by DBX. */
  dbType: string;
  host: string | null;
  port: number | null;
  database: string | null;
  groupPath: string[];
  note: string | null;
}

export type ConnectionEnvironment = "development" | "production";
export type ConnectionStatus = "connected" | "error" | "unknown" | "disabled" | "unsupported";

export interface ConnectionSummary {
  id: string;
  name: string;
  /** Normalized engine for supported connections, otherwise null. */
  engine: DbEngine | null;
  /** Raw db_type reported by DBX. */
  dbType: string;
  host: string | null;
  port: number | null;
  database: string | null;
  groupPath: string[];
  note: string | null;
  supported: boolean;
  enabled: boolean;
  environment: ConnectionEnvironment;
  status: ConnectionStatus;
  lastError: ServiceFailure | null;
  /** Short server version reported by the engine, e.g. "16.10". */
  serverVersion: string | null;
  /** Epoch milliseconds of the last stored sample, or null when none exists yet. */
  lastSampleAt: number | null;
}

export interface DbxQueryOptions {
  database?: string;
  timeoutSecs?: number;
  maxRows?: number;
}

export interface DbxQueryResult {
  columns: string[];
  /** Row values as arrays, aligned with `columns`. Numbers may arrive as strings from MySQL. */
  rows: unknown[][];
  execution_time_ms: number;
  truncated: boolean;
}

export interface SeriesQuery {
  connectionId: string;
  metric: MetricKey;
  /** Epoch milliseconds, inclusive. */
  from: number;
  /** Epoch milliseconds, exclusive. */
  to: number;
  /** Bucket width in seconds. The service picks a default when omitted. */
  stepSec?: number;
}

export interface SeriesPoint {
  timestamp: number;
  value: MetricValue;
}

export interface TimeRange {
  /** Epoch milliseconds, inclusive. */
  from: number;
  /** Epoch milliseconds, exclusive. */
  to: number;
}

export interface SeriesResponse {
  connectionId: string;
  metric: MetricKey;
  from: number;
  to: number;
  stepSec: number;
  points: SeriesPoint[];
  /** Periods inside [from, to) without samples (Vetta was closed, collection failed, ...). */
  gaps: TimeRange[];
}

/** Only normalized query templates are ever stored; raw SQL is never collected. */
export const MAX_QUERY_TEMPLATE_CHARS = 300;

export interface SlowQueryEntry {
  connectionId: string;
  /** Database the normalized statement ran in, when the engine reports it. */
  database: string | null;
  queryId: string | null;
  /** Normalized query template (literals removed), truncated to MAX_QUERY_TEMPLATE_CHARS. */
  template: string;
  calls: number | null;
  totalMs: number | null;
  meanMs: number | null;
  maxMs: number | null;
  rowsExamined: number | null;
  rowsSent: number | null;
  noIndexUsed: number | null;
  tempDiskTables: number | null;
  /** Change in calls compared with the previous capture; null on the first capture. */
  deltaCalls: number | null;
  /** Change in total time (ms) compared with the previous capture; null on the first capture. */
  deltaTotalMs: number | null;
  capturedAt: number;
}

export interface SlowQueriesResponse {
  connectionId: string;
  /** Null until a slow-query capture has run for this connection. */
  capturedAt: number | null;
  entries: SlowQueryEntry[];
  limitations: CapabilityLimitation[];
}

export interface TableCapacityEntry {
  connectionId: string;
  database: string | null;
  schema: string | null;
  table: string;
  totalBytes: number | null;
  tableBytes: number | null;
  indexBytes: number | null;
  freeBytes: number | null;
  estimatedRows: number | null;
  deadTuples: number | null;
  deadTupleRatio: number | null;
  capturedAt: number;
}

export interface DatabaseCapacityEntry {
  connectionId: string;
  database: string;
  sizeBytes: number | null;
  capturedAt: number;
}

export interface CapacityResponse {
  connectionId: string;
  /** Null until a capacity capture has run for this connection. */
  capturedAt: number | null;
  databases: DatabaseCapacityEntry[];
  /** Sum of all accessible databases; `databases` may list only the first 50. */
  totalSizeBytes: number | null;
  /** Which database `tables` belongs to; null for MySQL where tables are instance-wide. */
  tablesDatabase: string | null;
  tables: TableCapacityEntry[];
  limitations: CapabilityLimitation[];
}

export interface CapacityQuery {
  connectionId: string;
  /**
   * Optional database to list tables for (PostgreSQL). Users trigger this when opening one
   * database; the service caches the per-database table result for 1 hour.
   */
  database?: string;
}

/**
 * One waiting session and the sessions blocking it. Raw SQL and locked key values are
 * never part of this contract.
 */
export interface BlockingEntry {
  connectionId: string;
  /** Waiting session or thread id. */
  waitingSessionId: string | null;
  /** One waiting session may have several blockers. */
  blockingSessionIds: string[];
  waitSec: number | null;
  blockingTxSec: number | null;
  database: string | null;
  table: string | null;
  capturedAt: number;
}

export interface BlockingResponse {
  connectionId: string;
  /** Null until a blocking capture has run for this connection. */
  capturedAt: number | null;
  entries: BlockingEntry[];
  limitations: CapabilityLimitation[];
}

export const CAPABILITY_LIMITATION_CODES = [
  "pg_stat_statements_missing",
  "pg_stat_statements_not_preloaded",
  "pg_session_details_restricted",
  "performance_schema_disabled",
  "performance_schema_unavailable",
  "process_privilege_missing",
  "deadlocks_counter_unavailable",
  "slow_queries_unavailable",
  "replication_status_denied",
  "session_tx_details_unavailable",
  "query_result_truncated",
  "unsupported_engine",
  "database_size_restricted",
  "tps_explicit_transactions_only",
  "unknown",
] as const;

export type CapabilityLimitationCode = (typeof CAPABILITY_LIMITATION_CODES)[number];

/** Explains a metric that could not be collected, without failing the whole round. */
export interface CapabilityLimitation {
  code: CapabilityLimitationCode;
  /** Readable reason. UI may map known codes to localized copy. */
  message: string;
  affectedMetrics: MetricKey[];
}

export type AlertSeverity = "info" | "warning" | "critical";
export type AlertState = "firing" | "resolved";

export const ALERT_RULES = [
  "unavailable",
  "slow_response",
  "connections_high",
  "idle_in_transaction",
  "long_transaction",
  "lock_waiting",
  "deadlocks",
  "cache_hit_low",
  "temp_disk_high",
  "dead_tuples_high",
  "replication_lag",
] as const;

export type AlertRule = (typeof ALERT_RULES)[number];

/** The service reports facts only; the plugin composes any user-facing wording per locale. */
export interface AlertEntry {
  id: string;
  connectionId: string;
  rule: AlertRule;
  severity: AlertSeverity;
  state: AlertState;
  metric: MetricKey | null;
  value: number | null;
  threshold: number | null;
  triggeredAt: number;
  updatedAt: number;
  resolvedAt: number | null;
}

export interface AlertsResponse {
  generatedAt: number;
  alerts: AlertEntry[];
}

export const MIN_SAMPLE_INTERVAL_SEC = 60;
export const MAX_SAMPLE_INTERVAL_SEC = 3600;
export const DEFAULT_SAMPLE_INTERVAL_SEC = 300;
export const MIN_RETENTION_DAYS = 1;
export const MAX_RETENTION_DAYS = 365;
export const DEFAULT_RETENTION_DAYS = 7;

export interface ConnectionSettings {
  /** Connections start disabled; the user opts each one in. */
  enabled: boolean;
  /** Development connections are display-only and never raise reminders. Default: development. */
  environment: ConnectionEnvironment;
}

export interface ObservatorySettings {
  /** Collection interval in seconds, clamped to [MIN_SAMPLE_INTERVAL_SEC, MAX_SAMPLE_INTERVAL_SEC]. */
  sampleIntervalSec: number;
  /** How many days of history JSONL files are kept. */
  retentionDays: number;
  /** Per connection id. Connections absent from this map default to disabled + development. */
  connections: Record<string, ConnectionSettings>;
  /** Optional user-provided path to dbx-mcp; tried before the built-in search order. */
  dbxMcpPath: string | null;
}

export const DEFAULT_SETTINGS: ObservatorySettings = {
  sampleIntervalSec: DEFAULT_SAMPLE_INTERVAL_SEC,
  retentionDays: DEFAULT_RETENTION_DAYS,
  connections: {},
  dbxMcpPath: null,
};

export function connectionSettings(settings: ObservatorySettings, connectionId: string): ConnectionSettings {
  return settings.connections[connectionId] ?? { enabled: false, environment: "development" };
}

export interface ConnectionSettingsUpdate {
  enabled?: boolean;
  environment?: ConnectionEnvironment;
}

/** Partial settings update; `connections` entries are merged by connection id. */
export interface SettingsUpdate {
  sampleIntervalSec?: number;
  retentionDays?: number;
  connections?: Record<string, ConnectionSettingsUpdate>;
  dbxMcpPath?: string | null;
}

export interface SettingsResponse {
  settings: ObservatorySettings;
  /** Estimated dbx-mcp tool calls per day with the current settings, for the MCP history hint. */
  estimatedDailyCalls: number;
}

export interface SampleNowRequest {
  connectionId?: string;
}

export type ObservatoryErrorCode =
  | "dbx_mcp_missing"
  | "dbx_mcp_failed"
  | "connection_denied"
  | "connection_failed"
  | "query_failed"
  | "unsupported_engine"
  | "invalid_request"
  | "unauthorized"
  | "not_implemented"
  | "not_found"
  | "unknown";

export interface ServiceFailure {
  code: ObservatoryErrorCode;
  /** Readable reason. Never contains passwords, connection strings or raw SQL. */
  message: string;
  /** Original DBX error code when the upstream reported one, e.g. CONNECTION_OUT_OF_SCOPE. */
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
  dbxMcp: DbxMcpStatus;
}

export interface ConnectionsResponse {
  connections: ConnectionSummary[];
  /** Epoch milliseconds when the list was fetched from dbx-mcp. */
  fetchedAt: number;
  source: "dbx_mcp" | "cache";
  dbxMcp: DbxMcpStatus;
}

export interface SamplingStatus {
  intervalSec: number;
  lastRoundAt: number | null;
  nextRoundAt: number | null;
}

export type ReplicationState = "not_configured" | "replicating" | "stopped" | "standby" | "unknown";

export interface ReplicationStatus {
  state: ReplicationState;
  lagSec: number | null;
}

export interface OverviewResponse {
  generatedAt: number;
  connections: ConnectionSummary[];
  latestSamples: Record<string, MetricSample | null>;
  alerts: AlertEntry[];
  dbxMcp: DbxMcpStatus;
  sampling: SamplingStatus;
  /** Capability limitations per connection id. */
  limitations: Record<string, CapabilityLimitation[]>;
  /** Replication state per connection id. */
  replication: Record<string, ReplicationStatus>;
}

/** HTTP route table shared by the service router and the renderer client. */
export const ROUTES = {
  health: { method: "GET", path: "/health" },
  connections: { method: "GET", path: "/api/v1/connections" },
  overview: { method: "GET", path: "/api/v1/overview" },
  series: { method: "GET", path: "/api/v1/series" },
  slowQueries: { method: "GET", path: "/api/v1/slow-queries" },
  /**
   * GET /api/v1/capacity?connectionId=...[&database=...]
   * For PostgreSQL, `database` asks for that database's tables; the result is cached for 1 hour.
   * MySQL returns instance-wide tables with `tablesDatabase: null`.
   */
  capacity: { method: "GET", path: "/api/v1/capacity" },
  blocking: { method: "GET", path: "/api/v1/blocking" },
  alerts: { method: "GET", path: "/api/v1/alerts" },
  settingsGet: { method: "GET", path: "/api/v1/settings" },
  settingsPut: { method: "PUT", path: "/api/v1/settings" },
  sampleNow: { method: "POST", path: "/api/v1/sample" },
} as const;

export type RouteName = keyof typeof ROUTES;

export const ROUTE_LIST: ReadonlyArray<{ name: RouteName; method: string; path: string; implemented: boolean }> = [
  { name: "health", ...ROUTES.health, implemented: true },
  { name: "connections", ...ROUTES.connections, implemented: true },
  { name: "overview", ...ROUTES.overview, implemented: true },
  { name: "series", ...ROUTES.series, implemented: true },
  { name: "slowQueries", ...ROUTES.slowQueries, implemented: true },
  { name: "capacity", ...ROUTES.capacity, implemented: true },
  { name: "blocking", ...ROUTES.blocking, implemented: true },
  { name: "alerts", ...ROUTES.alerts, implemented: true },
  { name: "settingsGet", ...ROUTES.settingsGet, implemented: true },
  { name: "settingsPut", ...ROUTES.settingsPut, implemented: true },
  { name: "sampleNow", ...ROUTES.sampleNow, implemented: true },
];
