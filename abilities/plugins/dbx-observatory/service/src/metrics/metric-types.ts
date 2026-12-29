import {
  METRIC_KEYS,
  emptyMetricValues,
  type CapabilityLimitationCode,
  type DbEngine,
  type MetricKey,
  type MetricValues,
} from "../contract";

export { METRIC_KEYS, emptyMetricValues };
export type { DbEngine, MetricKey, MetricValues };

export type PartialMetricValues = Partial<Record<MetricKey, number | null>>;

/**
 * Metric semantics codes exported for the UI. MySQL tps (and rollback_ratio)
 * are based on Com_commit/Com_rollback / statement commit+rollback counters,
 * which do not include autocommit statements; they describe explicit
 * transactions only.
 */
export const METRIC_SEMANTICS = {
  tpsExplicitTransactionsOnly: "tps_explicit_transactions_only",
} as const;

export type MetricSemanticsCode =
  (typeof METRIC_SEMANTICS)[keyof typeof METRIC_SEMANTICS];

/**
 * Stable limitation codes returned when a capability or permission is missing.
 * The collection round still succeeds; callers surface these codes to the UI.
 */
export const LIMITATION_CODES = {
  pgStatStatementsMissing: "pg_stat_statements_missing",
  pgStatStatementsNotPreloaded: "pg_stat_statements_not_preloaded",
  pgSessionDetailsRestricted: "pg_session_details_restricted",
  databaseSizeRestricted: "database_size_restricted",
  tpsExplicitTransactionsOnly: "tps_explicit_transactions_only",
  performanceSchemaDisabled: "performance_schema_disabled",
  performanceSchemaUnavailable: "performance_schema_unavailable",
  processPrivilegeMissing: "process_privilege_missing",
  deadlocksCounterUnavailable: "deadlocks_counter_unavailable",
  slowQueriesUnavailable: "slow_queries_unavailable",
  replicationStatusDenied: "replication_status_denied",
  sessionTxDetailsUnavailable: "session_tx_details_unavailable",
  resultTruncated: "query_result_truncated",
  unsupportedEngine: "unsupported_engine",
} as const;

export type LimitationCode = CapabilityLimitationCode;

export interface EngineVersion {
  major: number;
  minor: number;
  patch: number;
  raw: string;
}

export interface PgStatStatementsCapability {
  /**
   * pg_stat_statements is installed per database. Availability can only be
   * detected in the database the DBX connection is currently connected to.
   */
  scope: "connected_database";
  /** Extension is created in the connected database (in any schema). */
  installed: boolean;
  /** Schema that owns the extension, when installed. */
  schema: string | null;
  /** shared_preload_libraries contains pg_stat_statements. */
  preloaded: boolean | null;
  /** Installed and preloaded: the view can be queried without error. */
  usable: boolean;
}

export interface EngineCapabilities {
  engine: DbEngine;
  versionText: string | null;
  version: EngineVersion | null;
  isStandby: boolean | null;
  pgStatStatements: PgStatStatementsCapability | null;
  performanceSchemaEnabled: boolean | null;
  slowQueriesUsable: boolean;
  limitations: LimitationCode[];
}

/**
 * Cumulative counters kept between two samples. Rates and ratios are derived
 * only by the pure rate calculator.
 */
export interface CounterSample {
  uptimeSec: number | null;
  commits: number | null;
  rollbacks: number | null;
  queryCalls: number | null;
  cacheHits: number | null;
  cacheMisses: number | null;
  tmpTables: number | null;
  tmpDiskTables: number | null;
  tempFiles: number | null;
  tempBytes: number | null;
  deadlocks: number | null;
  statsReset: string | null;
}

export function emptyCounterSample(): CounterSample {
  return {
    uptimeSec: null,
    commits: null,
    rollbacks: null,
    queryCalls: null,
    cacheHits: null,
    cacheMisses: null,
    tmpTables: null,
    tmpDiskTables: null,
    tempFiles: null,
    tempBytes: null,
    deadlocks: null,
    statsReset: null,
  };
}

export interface ParsedCore {
  metrics: PartialMetricValues;
  counters: CounterSample;
  capabilities: EngineCapabilities;
  limitations: LimitationCode[];
  /** Collector session was excluded from session/transaction counts. */
  selfExcluded: boolean;
  /** Longest current lock wait in seconds (internal alert input, not a MetricKey). */
  longestLockWaitSec: number | null;
  /** Longest idle-in-transaction time in seconds (internal alert input, not a MetricKey). */
  longestIdleInTxSec: number | null;
  truncated: boolean;
}

export interface SlowQueryEntry {
  queryId: string | null;
  digest: string | null;
  template: string;
  databaseName: string | null;
  schemaName: string | null;
  calls: number | null;
  totalTimeMs: number | null;
  meanTimeMs: number | null;
  maxTimeMs: number | null;
  rows: number | null;
  rowsExamined: number | null;
  rowsSent: number | null;
  blocksHit: number | null;
  blocksRead: number | null;
  tempBlocksWritten: number | null;
  tempDiskTables: number | null;
  noIndexUsed: number | null;
  errors: number | null;
  firstSeen: string | null;
  lastSeen: string | null;
}

export interface ParsedSlowQueries {
  entries: SlowQueryEntry[];
  /** Rows dropped because the template was not safe to keep. */
  filteredOut: number;
  truncated: boolean;
  limitations: LimitationCode[];
}

export interface DatabaseCapacityEntry {
  name: string;
  sizeBytes: number;
  freeBytes: number | null;
  tableCount: number | null;
  isCurrent: boolean | null;
}

export interface TableCapacityEntry {
  database: string | null;
  schema: string;
  table: string;
  totalBytes: number;
  dataBytes: number | null;
  indexBytes: number | null;
  freeBytes: number | null;
  estimatedRows: number | null;
  deadRows: number | null;
  /** Fraction in [0, 1], converted from the SQL percentage. */
  deadRatio: number | null;
  lastVacuum: string | null;
  lastAnalyze: string | null;
  engine: string | null;
}

export interface ParsedCapacity {
  metrics: PartialMetricValues;
  totalSizeBytes: number | null;
  databases: DatabaseCapacityEntry[];
  tables: TableCapacityEntry[];
  truncated: boolean;
  limitations: LimitationCode[];
}

export interface ParsedDatabaseCapacity {
  metrics: PartialMetricValues;
  totalSizeBytes: number | null;
  databases: DatabaseCapacityEntry[];
  skippedDatabases: number;
  truncated: boolean;
  limitations: LimitationCode[];
}

export interface ParsedTableCapacity {
  tables: TableCapacityEntry[];
  truncated: boolean;
  limitations: LimitationCode[];
}

export interface LockChainEntry {
  waitingPid: number | null;
  waitingThread: number | null;
  waitingTrxId: string | null;
  waitingUser: string | null;
  waitingDatabase: string | null;
  waitingApplication: string | null;
  waitingState: string | null;
  waitingSchema: string | null;
  waitingTable: string | null;
  waitingLockMode: string | null;
  waitEventType: string | null;
  waitEvent: string | null;
  waitSec: number | null;
  waitingTxSec: number | null;
  blockingPids: number[];
  blockingThread: number | null;
  blockingTrxId: string | null;
  blockingTxSec: number | null;
}

export interface ParsedLockChains {
  entries: LockChainEntry[];
  truncated: boolean;
  limitations: LimitationCode[];
}

export type ReplicationState =
  | "not_configured"
  | "replicating"
  | "stopped"
  | "standby";

export interface ReplicationEntry {
  channel: string | null;
  applicationName: string | null;
  state: string | null;
  syncState: string | null;
  ioRunning: boolean | null;
  sqlRunning: boolean | null;
  stopped: boolean;
  lagSec: number | null;
  sentLagBytes: number | null;
  replayLagBytes: number | null;
  caughtUp: boolean | null;
  replayPaused: boolean | null;
  ioError: boolean;
  sqlError: boolean;
}

export interface ParsedReplication {
  metrics: PartialMetricValues;
  configured: boolean;
  isStandby: boolean;
  state: ReplicationState;
  lagSec: number | null;
  entries: ReplicationEntry[];
  truncated: boolean;
  limitations: LimitationCode[];
}
