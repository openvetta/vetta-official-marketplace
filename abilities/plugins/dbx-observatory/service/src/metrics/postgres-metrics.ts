import {
  LIMITATION_CODES,
  emptyCounterSample,
  type EngineCapabilities,
  type EngineVersion,
  type LimitationCode,
  type LockChainEntry,
  type ParsedCore,
  type ParsedDatabaseCapacity,
  type ParsedLockChains,
  type ParsedReplication,
  type ParsedSlowQueries,
  type ParsedTableCapacity,
  type PartialMetricValues,
  type ReplicationEntry,
  type SlowQueryEntry,
} from "./metric-types";
import {
  firstRecord,
  resultExecutionMs,
  resultTruncated,
  toBoolean,
  toNumber,
  toStringValue,
  toRecords,
  type DbxQueryResult,
} from "./query-result";
import { sanitizeSlowQueryTemplate } from "./privacy";
import {
  isPostgresSlowQueryExecTime,
  parsePostgresVersionNum,
  parseVersionText,
} from "./version";

export function quotePgIdent(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

export interface PostgresCoreOptions {
  /** Include pg_stat_statements calls when the view is usable. */
  pgStatStatementsSchema?: string | null;
  /**
   * Include the pg_locks.waitstart lock-wait duration. Only PostgreSQL 14+
   * has that column; leave undefined/false on the first round (unknown
   * version) and the column is reported as null instead of failing.
   */
  lockWaitStart?: boolean;
}

/**
 * One query per round: activity snapshot (self excluded) + counters summed
 * across all databases (a DBX connection often has no default database) +
 * capability detection (extension schema and preload list).
 * statement_calls is instance-wide (all databases).
 */
export function buildPostgresCoreQuery(
  options: PostgresCoreOptions = {},
): string {
  const statementCalls = options.pgStatStatementsSchema
    ? `,\n  (SELECT COALESCE(SUM(calls), 0)
     FROM ${quotePgIdent(options.pgStatStatementsSchema)}.pg_stat_statements) AS statement_calls`
    : "";
  // pg_locks.waitstart (PostgreSQL 14+) is the real wait duration. It can be null
  // for a very short moment right after the wait starts, so MAX() ignores those
  // rows and the value stays null when it is genuinely unknown.
  const lockWaiters = options.lockWaitStart === true;
  const waitersCte = lockWaiters
    ? `, waiters AS (
  SELECT MAX(EXTRACT(EPOCH FROM now() - l.waitstart))::bigint AS longest_lock_wait_sec
  FROM pg_locks l
  WHERE NOT l.granted
    AND l.pid <> pg_backend_pid()
)`
    : "";
  const lockWaitColumn = lockWaiters
    ? "waiters.longest_lock_wait_sec"
    : "NULL::bigint AS longest_lock_wait_sec";
  const waitersJoin = lockWaiters ? " CROSS JOIN waiters" : "";

  return `WITH act AS (
  SELECT
    count(*) FILTER (WHERE backend_type = 'client backend') AS client_backends,
    count(*) FILTER (WHERE query = '<insufficient privilege>') AS hidden_sessions,
    count(*) FILTER (WHERE backend_type = 'client backend' AND state = 'active' AND pid <> pg_backend_pid()) AS active,
    count(*) FILTER (WHERE backend_type = 'client backend' AND state = 'idle') AS idle,
    count(*) FILTER (WHERE backend_type = 'client backend' AND state IN ('idle in transaction', 'idle in transaction (aborted)')) AS idle_in_tx,
    count(*) FILTER (WHERE backend_type = 'client backend' AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()) AS lock_waiters,
    COALESCE(MAX(EXTRACT(EPOCH FROM now() - xact_start)) FILTER (WHERE backend_type = 'client backend' AND pid <> pg_backend_pid() AND xact_start IS NOT NULL), 0)::bigint AS longest_tx_sec,
    COALESCE(MAX(EXTRACT(EPOCH FROM now() - query_start)) FILTER (WHERE backend_type = 'client backend' AND state = 'active' AND pid <> pg_backend_pid()), 0)::bigint AS longest_query_sec,
    COALESCE(MAX(EXTRACT(EPOCH FROM now() - state_change)) FILTER (WHERE backend_type = 'client backend' AND state IN ('idle in transaction', 'idle in transaction (aborted)') AND pid <> pg_backend_pid()), 0)::bigint AS longest_idle_in_tx_sec
  FROM pg_stat_activity
), db AS (
  SELECT
    SUM(numbackends) AS numbackends,
    SUM(xact_commit) AS xact_commit,
    SUM(xact_rollback) AS xact_rollback,
    SUM(blks_read) AS blks_read,
    SUM(blks_hit) AS blks_hit,
    SUM(temp_files) AS temp_files,
    SUM(temp_bytes) AS temp_bytes,
    SUM(deadlocks) AS deadlocks,
    COALESCE(MAX(stats_reset)::text, '') || '|' || COALESCE(SUM(EXTRACT(EPOCH FROM stats_reset)), 0)::bigint::text AS stats_reset,
    COUNT(*) AS database_count
  FROM pg_stat_database
  WHERE datname IS NOT NULL
)${waitersCte}
SELECT
  current_setting('server_version_num')::int AS server_version_num,
  version() AS version_text,
  pg_is_in_recovery() AS is_standby,
  EXTRACT(EPOCH FROM now() - pg_postmaster_start_time())::bigint AS uptime_sec,
  current_setting('max_connections')::int AS max_connections,
  COALESCE(current_setting('shared_preload_libraries', true), '') AS preload_libraries,
  (SELECT n.nspname
     FROM pg_extension e
     JOIN pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname = 'pg_stat_statements') AS pg_stat_statements_schema,
  act.client_backends,
  act.hidden_sessions,
  act.active,
  act.idle,
  act.idle_in_tx,
  act.lock_waiters,
  act.longest_tx_sec,
  act.longest_query_sec,
  ${lockWaitColumn},
  act.longest_idle_in_tx_sec,
  db.numbackends,
  db.xact_commit,
  db.xact_rollback,
  db.blks_read,
  db.blks_hit,
  db.temp_files,
  db.temp_bytes,
  db.deadlocks,
  db.stats_reset,
  db.database_count${statementCalls}
FROM act CROSS JOIN db${waitersJoin}`;
}

/**
 * Slow queries across all databases (pg_stat_statements tracks the whole
 * instance); join pg_database to expose the database name. Normalized
 * templates only, truncated to 300 characters.
 */
export function buildPostgresSlowQueriesQuery(options: {
  schema: string;
  version: EngineVersion | null;
}): string {
  const timeColumns = isPostgresSlowQueryExecTime(options.version)
    ? "s.total_exec_time, s.mean_exec_time, s.max_exec_time"
    : "s.total_time AS total_exec_time, s.mean_time AS mean_exec_time, s.max_time AS max_exec_time";
  return `SELECT
  s.queryid,
  d.datname AS database_name,
  s.calls,
  ${timeColumns},
  s.rows,
  s.shared_blks_hit,
  s.shared_blks_read,
  s.temp_blks_written,
  left(s.query, 300) AS query_text
FROM ${quotePgIdent(options.schema)}.pg_stat_statements s
LEFT JOIN pg_database d ON d.oid = s.dbid
WHERE s.query NOT ILIKE '%pg_stat_%'
  AND s.query NOT ILIKE '%pg_extension%'
  AND s.query ~* '^[[:space:]]*(select|insert|update|delete|merge|with|values|table)[[:space:]]'
ORDER BY total_exec_time DESC
LIMIT 20`;
}

/**
 * Hourly database sizes across all accessible, connectable, non-template
 * databases. Databases the current user cannot size are skipped (skipped
 * count in the summary row) so the query never fails as a whole.
 */
export function buildPostgresDatabaseCapacityQuery(): string {
  return `WITH dbs AS (
  SELECT
    datname,
    oid,
    (has_database_privilege(oid, 'CONNECT') OR pg_has_role(current_user, 'pg_read_all_stats', 'USAGE')) AS accessible
  FROM pg_database
  WHERE datallowconn AND NOT datistemplate
), sized AS (
  SELECT
    datname,
    pg_database_size(datname) AS size_bytes,
    (datname = current_database()) AS is_current
  FROM dbs
  WHERE accessible
), summary AS (
  SELECT
    COALESCE(SUM(size_bytes), 0) AS total_bytes,
    (SELECT COUNT(*) FROM dbs WHERE NOT accessible) AS skipped_databases
  FROM sized
)
SELECT
  'database'::text AS kind,
  datname AS database_name,
  size_bytes,
  is_current,
  NULL::bigint AS skipped_databases
FROM sized
UNION ALL
SELECT
  'summary'::text AS kind,
  NULL::text AS database_name,
  total_bytes AS size_bytes,
  NULL::boolean AS is_current,
  skipped_databases
FROM summary
ORDER BY kind, size_bytes DESC`;
}

/**
 * Top tables by size and by dead rows for ONE database. The caller passes
 * that database to dbx_query (database parameter) and includes its name via
 * current_database(). Other databases are queried on demand from the UI.
 */
export function buildPostgresTableCapacityQuery(): string {
  return `WITH top_size AS (
  SELECT
    current_database() AS database_name,
    schemaname AS schema_name,
    relname AS table_name,
    pg_total_relation_size(relid) AS total_bytes,
    pg_table_size(relid) AS table_bytes,
    pg_indexes_size(relid) AS index_bytes,
    n_live_tup AS est_rows,
    n_dead_tup AS dead_rows,
    CASE WHEN n_live_tup + n_dead_tup > 0
         THEN round(100.0 * n_dead_tup / (n_live_tup + n_dead_tup), 1)
         ELSE 0 END AS dead_pct,
    GREATEST(last_vacuum, last_autovacuum) AS last_vacuum,
    GREATEST(last_analyze, last_autoanalyze) AS last_analyze
  FROM pg_stat_user_tables
  ORDER BY pg_total_relation_size(relid) DESC
  LIMIT 30
),
top_dead AS (
  SELECT
    current_database() AS database_name,
    schemaname AS schema_name,
    relname AS table_name,
    pg_total_relation_size(relid) AS total_bytes,
    pg_table_size(relid) AS table_bytes,
    pg_indexes_size(relid) AS index_bytes,
    n_live_tup AS est_rows,
    n_dead_tup AS dead_rows,
    CASE WHEN n_live_tup + n_dead_tup > 0
         THEN round(100.0 * n_dead_tup / (n_live_tup + n_dead_tup), 1)
         ELSE 0 END AS dead_pct,
    GREATEST(last_vacuum, last_autovacuum) AS last_vacuum,
    GREATEST(last_analyze, last_autoanalyze) AS last_analyze
  FROM pg_stat_user_tables
  WHERE n_dead_tup > 0
  ORDER BY n_dead_tup DESC
  LIMIT 20
),
tabs AS (
  SELECT * FROM top_size
  UNION
  SELECT * FROM top_dead
)
SELECT
  'table'::text AS kind,
  database_name,
  schema_name,
  table_name,
  total_bytes,
  table_bytes,
  index_bytes,
  est_rows,
  dead_rows,
  dead_pct,
  last_vacuum,
  last_analyze
FROM tabs
ORDER BY total_bytes DESC`;
}

export interface PostgresCapacityDatabaseCandidate {
  name: string;
  sizeBytes: number;
  isTemplate?: boolean;
}

/**
 * Chooses the database for the scheduled table-capacity query: the configured
 * connection database when present, otherwise the largest non-template
 * database. Returns null when no candidate exists.
 */
export function choosePostgresTableDatabase(input: {
  configuredDatabase?: string | null;
  databases: PostgresCapacityDatabaseCandidate[];
}): string | null {
  const configured = input.configuredDatabase?.trim();
  if (configured) {
    return configured;
  }
  let best: PostgresCapacityDatabaseCandidate | null = null;
  for (const candidate of input.databases) {
    if (candidate.isTemplate === true) {
      continue;
    }
    if (
      best === null ||
      candidate.sizeBytes > best.sizeBytes ||
      (candidate.sizeBytes === best.sizeBytes && candidate.name < best.name)
    ) {
      best = candidate;
    }
  }
  return best ? best.name : null;
}

/**
 * Conditional query, run only when core reports lock_waiters > 0.
 * On PostgreSQL 14+ the wait duration comes from pg_locks.waitstart, the real
 * time the session has been waiting for a lock. On 13 and older, or before the
 * version is known, wait_sec is null and reminders fall back to the waiter count.
 */
export function buildPostgresLockChainQuery(
  options: { lockWaitStart?: boolean } = {},
): string {
  const waitSecColumn =
    options.lockWaitStart === true
      ? `(SELECT MAX(EXTRACT(EPOCH FROM now() - l.waitstart))::bigint
     FROM pg_locks l
    WHERE l.pid = w.pid AND NOT l.granted AND l.waitstart IS NOT NULL) AS wait_sec`
      : "NULL::bigint AS wait_sec";
  return `SELECT
  w.pid AS waiting_pid,
  w.datname AS waiting_db,
  w.usename AS waiting_user,
  w.application_name AS waiting_app,
  w.state AS waiting_state,
  w.wait_event_type,
  w.wait_event,
  ${waitSecColumn},
  EXTRACT(EPOCH FROM now() - w.xact_start)::bigint AS waiting_tx_sec,
  EXTRACT(EPOCH FROM now() - w.query_start)::bigint AS waiting_query_sec,
  array_to_string(pg_blocking_pids(w.pid), ',') AS blocking_pids
FROM pg_stat_activity w
WHERE w.wait_event_type = 'Lock'
  AND w.pid <> pg_backend_pid()
ORDER BY waiting_query_sec DESC NULLS LAST
LIMIT 20`;
}

/** Probe hourly (or every round once replication is detected). */
export function buildPostgresReplicationQuery(isStandby: boolean): string {
  if (isStandby) {
    return `SELECT
  pg_last_wal_receive_lsn() = pg_last_wal_replay_lsn() AS caught_up,
  CASE WHEN pg_last_wal_receive_lsn() = pg_last_wal_replay_lsn() THEN 0
       ELSE EXTRACT(EPOCH FROM now() - pg_last_xact_replay_timestamp()) END AS replay_lag_sec,
  pg_is_wal_replay_paused() AS replay_paused
WHERE pg_is_in_recovery()`;
  }
  return `SELECT
  application_name,
  client_addr::text AS client_addr,
  state,
  sync_state,
  pg_wal_lsn_diff(pg_current_wal_lsn(), sent_lsn)::bigint AS sent_lag_bytes,
  pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn)::bigint AS replay_lag_bytes,
  EXTRACT(EPOCH FROM replay_lag) AS replay_lag_sec
FROM pg_stat_replication
LIMIT 50`;
}

/**
 * Collector session handling: pg_backend_pid() is excluded from active
 * sessions, long queries, transactions and lock waiters. connections_used
 * subtracts the collector session from client_backends (or numbackends when
 * session details are restricted), so it does not include our own connection.
 */
export function parsePostgresCore(result: DbxQueryResult): ParsedCore {
  const record = firstRecord(result);
  const limitations: LimitationCode[] = [];
  const truncated = resultTruncated(result);
  const metrics: PartialMetricValues = {
    response_ms: resultExecutionMs(result),
    uptime_sec: null,
    connections_used: null,
    connections_max: null,
    sessions_active: null,
    sessions_idle: null,
    sessions_idle_in_tx: null,
    longest_tx_sec: null,
    longest_query_sec: null,
    lock_waiters: null,
  };
  const counters = emptyCounterSample();
  let longestLockWaitSec: number | null = null;
  let longestIdleInTxSec: number | null = null;

  if (!record) {
    if (truncated) limitations.push(LIMITATION_CODES.resultTruncated);
    return {
      metrics,
      counters,
      capabilities: {
        engine: "postgres",
        versionText: null,
        version: null,
        isStandby: null,
        pgStatStatements: {
          scope: "connected_database",
          installed: false,
          schema: null,
          preloaded: null,
          usable: false,
        },
        performanceSchemaEnabled: null,
        slowQueriesUsable: false,
        limitations: [...limitations],
      },
      limitations,
      selfExcluded: true,
      longestLockWaitSec: null,
      longestIdleInTxSec: null,
      truncated,
    };
  }

  const versionNum = toNumber(record.server_version_num);
  const versionText = toStringValue(record.version_text);
  const version =
    parsePostgresVersionNum(versionNum) ?? parseVersionText(versionText);
  const preloadRaw = toStringValue(record.preload_libraries) ?? "";
  const preloadList = preloadRaw
    .split(",")
    .map((item) => item.trim().replace(/^"|"$/g, ""))
    .filter((item) => item !== "");
  const preloaded = preloadList.includes("pg_stat_statements");
  const schema = toStringValue(record.pg_stat_statements_schema);
  const installed = schema !== null;
  const usable = installed && preloaded;
  if (!installed) {
    limitations.push(LIMITATION_CODES.pgStatStatementsMissing);
  } else if (!preloaded) {
    limitations.push(LIMITATION_CODES.pgStatStatementsNotPreloaded);
  }

  const isStandby = toBoolean(record.is_standby);
  const uptimeSec = toNumber(record.uptime_sec);
  const maxConnections = toNumber(record.max_connections);
  const hiddenSessions = toNumber(record.hidden_sessions) ?? 0;
  const numbackends = toNumber(record.numbackends);
  const clientBackends = toNumber(record.client_backends);

  metrics.uptime_sec = uptimeSec;
  metrics.connections_max = maxConnections;

  if (hiddenSessions > 0) {
    limitations.push(LIMITATION_CODES.pgSessionDetailsRestricted);
    metrics.connections_used =
      numbackends !== null ? Math.max(numbackends - 1, 0) : null;
    metrics.sessions_active = null;
    metrics.sessions_idle = null;
    metrics.sessions_idle_in_tx = null;
    metrics.longest_tx_sec = null;
    metrics.longest_query_sec = null;
    metrics.lock_waiters = null;
  } else {
    metrics.connections_used =
      clientBackends !== null
        ? Math.max(clientBackends - 1, 0)
        : numbackends !== null
          ? Math.max(numbackends - 1, 0)
          : null;
    metrics.sessions_active = toNumber(record.active);
    metrics.sessions_idle = toNumber(record.idle);
    metrics.sessions_idle_in_tx = toNumber(record.idle_in_tx);
    metrics.longest_tx_sec = toNumber(record.longest_tx_sec);
    metrics.longest_query_sec = toNumber(record.longest_query_sec);
    metrics.lock_waiters = toNumber(record.lock_waiters);
    longestLockWaitSec = toNumber(record.longest_lock_wait_sec);
    longestIdleInTxSec = toNumber(record.longest_idle_in_tx_sec);
  }

  counters.uptimeSec = uptimeSec;
  counters.commits = toNumber(record.xact_commit);
  counters.rollbacks = toNumber(record.xact_rollback);
  counters.queryCalls = toNumber(record.statement_calls);
  counters.cacheHits = toNumber(record.blks_hit);
  counters.cacheMisses = toNumber(record.blks_read);
  counters.tempFiles = toNumber(record.temp_files);
  counters.tempBytes = toNumber(record.temp_bytes);
  counters.deadlocks = toNumber(record.deadlocks);
  counters.statsReset = toStringValue(record.stats_reset);

  if (truncated) limitations.push(LIMITATION_CODES.resultTruncated);

  const capabilities: EngineCapabilities = {
    engine: "postgres",
    versionText,
    version,
    isStandby,
    pgStatStatements: {
      scope: "connected_database",
      installed,
      schema,
      preloaded,
      usable,
    },
    performanceSchemaEnabled: null,
    slowQueriesUsable: usable,
    limitations: [...limitations],
  };

  return {
    metrics,
    counters,
    capabilities,
    limitations,
    selfExcluded: true,
    longestLockWaitSec,
    longestIdleInTxSec,
    truncated,
  };
}

export function parsePostgresSlowQueries(
  result: DbxQueryResult,
): ParsedSlowQueries {
  const entries: SlowQueryEntry[] = [];
  let filteredOut = 0;
  for (const record of toRecords(result)) {
    const template = sanitizeSlowQueryTemplate(
      toStringValue(record.query_text) ?? "",
      { engine: "postgres" },
    );
    if (template === null) {
      filteredOut += 1;
      continue;
    }
    const queryIdValue = record.queryid;
    entries.push({
      queryId:
        queryIdValue === null || queryIdValue === undefined
          ? null
          : String(queryIdValue),
      digest: null,
      template,
      databaseName: toStringValue(record.database_name),
      schemaName: null,
      calls: toNumber(record.calls),
      totalTimeMs: toNumber(record.total_exec_time),
      meanTimeMs: toNumber(record.mean_exec_time),
      maxTimeMs: toNumber(record.max_exec_time),
      rows: toNumber(record.rows),
      rowsExamined: null,
      rowsSent: null,
      blocksHit: toNumber(record.shared_blks_hit),
      blocksRead: toNumber(record.shared_blks_read),
      tempBlocksWritten: toNumber(record.temp_blks_written),
      tempDiskTables: null,
      noIndexUsed: null,
      errors: null,
      firstSeen: null,
      lastSeen: null,
    });
  }
  const truncated = resultTruncated(result);
  return {
    entries,
    filteredOut,
    truncated,
    limitations: truncated ? [LIMITATION_CODES.resultTruncated] : [],
  };
}

export function parsePostgresDatabaseCapacity(
  result: DbxQueryResult,
): ParsedDatabaseCapacity {
  const databases: ParsedDatabaseCapacity["databases"] = [];
  let summaryTotal: number | null = null;
  let skippedDatabases = 0;
  for (const record of toRecords(result)) {
    const kind = (toStringValue(record.kind) ?? "").toLowerCase();
    if (kind === "database") {
      const name = toStringValue(record.database_name);
      const sizeBytes = toNumber(record.size_bytes);
      if (name === null || sizeBytes === null) continue;
      databases.push({
        name,
        sizeBytes,
        freeBytes: null,
        tableCount: null,
        isCurrent: toBoolean(record.is_current),
      });
    } else if (kind === "summary") {
      summaryTotal = toNumber(record.size_bytes);
      skippedDatabases = toNumber(record.skipped_databases) ?? 0;
    }
  }
  const totalSizeBytes =
    summaryTotal !== null
      ? summaryTotal
      : databases.length > 0
        ? databases.reduce((sum, entry) => sum + entry.sizeBytes, 0)
        : null;
  const truncated = resultTruncated(result);
  const limitations: LimitationCode[] = [];
  if (skippedDatabases > 0) {
    limitations.push(LIMITATION_CODES.databaseSizeRestricted);
  }
  if (truncated) {
    limitations.push(LIMITATION_CODES.resultTruncated);
  }
  return {
    metrics: { total_size_bytes: totalSizeBytes },
    totalSizeBytes,
    databases,
    skippedDatabases,
    truncated,
    limitations,
  };
}

export function parsePostgresTableCapacity(
  result: DbxQueryResult,
): ParsedTableCapacity {
  const tables: ParsedTableCapacity["tables"] = [];
  for (const record of toRecords(result)) {
    const schema = toStringValue(record.schema_name);
    const table = toStringValue(record.table_name);
    const totalBytes = toNumber(record.total_bytes);
    if (schema === null || table === null || totalBytes === null) continue;
    const deadPct = toNumber(record.dead_pct);
    tables.push({
      database: toStringValue(record.database_name),
      schema,
      table,
      totalBytes,
      dataBytes: toNumber(record.table_bytes),
      indexBytes: toNumber(record.index_bytes),
      freeBytes: null,
      estimatedRows: toNumber(record.est_rows),
      deadRows: toNumber(record.dead_rows),
      deadRatio: deadPct === null ? null : deadPct / 100,
      lastVacuum: toStringValue(record.last_vacuum),
      lastAnalyze: toStringValue(record.last_analyze),
      engine: null,
    });
  }
  const truncated = resultTruncated(result);
  return {
    tables,
    truncated,
    limitations: truncated ? [LIMITATION_CODES.resultTruncated] : [],
  };
}

function parsePidList(value: unknown): number[] {
  const text = toStringValue(value);
  if (!text) return [];
  return text
    .split(",")
    .map((part) => toNumber(part))
    .filter((part): part is number => part !== null);
}

export function parsePostgresLockChains(
  result: DbxQueryResult,
): ParsedLockChains {
  const entries: LockChainEntry[] = [];
  for (const record of toRecords(result)) {
    entries.push({
      waitingPid: toNumber(record.waiting_pid),
      waitingThread: null,
      waitingTrxId: null,
      waitingUser: toStringValue(record.waiting_user),
      waitingDatabase: toStringValue(record.waiting_db),
      waitingApplication: toStringValue(record.waiting_app),
      waitingState: toStringValue(record.waiting_state),
      waitingSchema: null,
      waitingTable: null,
      waitingLockMode: null,
      waitEventType: toStringValue(record.wait_event_type),
      waitEvent: toStringValue(record.wait_event),
      waitSec: toNumber(record.wait_sec),
      waitingTxSec: toNumber(record.waiting_tx_sec),
      blockingPids: parsePidList(record.blocking_pids),
      blockingThread: null,
      blockingTrxId: null,
      blockingTxSec: null,
    });
  }
  const truncated = resultTruncated(result);
  return {
    entries,
    truncated,
    limitations: truncated ? [LIMITATION_CODES.resultTruncated] : [],
  };
}

export function parsePostgresReplication(
  result: DbxQueryResult,
  isStandby: boolean,
): ParsedReplication {
  const truncated = resultTruncated(result);
  const limitations: LimitationCode[] = truncated
    ? [LIMITATION_CODES.resultTruncated]
    : [];
  const entries: ReplicationEntry[] = [];

  if (isStandby) {
    const record = firstRecord(result);
    if (!record) {
      return {
        metrics: { replication_lag_sec: null },
        configured: false,
        isStandby: true,
        state: "not_configured",
        lagSec: null,
        entries: [],
        truncated,
        limitations,
      };
    }
    const caughtUp = toBoolean(record.caught_up);
    const replayPaused = toBoolean(record.replay_paused);
    const lagSec = toNumber(record.replay_lag_sec);
    entries.push({
      channel: null,
      applicationName: null,
      state: caughtUp === true ? "caught_up" : "replaying",
      syncState: null,
      ioRunning: null,
      sqlRunning: null,
      stopped: false,
      lagSec,
      sentLagBytes: null,
      replayLagBytes: null,
      caughtUp,
      replayPaused,
      ioError: false,
      sqlError: false,
    });
    return {
      metrics: { replication_lag_sec: lagSec },
      configured: true,
      isStandby: true,
      state: "standby",
      lagSec,
      entries,
      truncated,
      limitations,
    };
  }

  for (const record of toRecords(result)) {
    const lagSec = toNumber(record.replay_lag_sec);
    entries.push({
      channel: null,
      applicationName: toStringValue(record.application_name),
      state: toStringValue(record.state),
      syncState: toStringValue(record.sync_state),
      ioRunning: null,
      sqlRunning: null,
      stopped: false,
      lagSec,
      sentLagBytes: toNumber(record.sent_lag_bytes),
      replayLagBytes: toNumber(record.replay_lag_bytes),
      caughtUp: null,
      replayPaused: null,
      ioError: false,
      sqlError: false,
    });
  }

  const configured = entries.length > 0;
  const numericLags = entries
    .map((entry) => entry.lagSec)
    .filter((value): value is number => value !== null);
  const lagSec = numericLags.length > 0 ? Math.max(...numericLags) : null;
  return {
    metrics: { replication_lag_sec: lagSec },
    configured,
    isStandby: false,
    state: configured ? "replicating" : "not_configured",
    lagSec,
    entries,
    truncated,
    limitations,
  };
}
