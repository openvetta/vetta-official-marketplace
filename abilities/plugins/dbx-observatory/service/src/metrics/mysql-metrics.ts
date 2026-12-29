import {
  LIMITATION_CODES,
  emptyCounterSample,
  type CounterSample,
  type DbEngine,
  type EngineCapabilities,
  type EngineVersion,
  type LimitationCode,
  type LockChainEntry,
  type ParsedCapacity,
  type ParsedCore,
  type ParsedLockChains,
  type ParsedReplication,
  type ParsedSlowQueries,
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
  type RowRecord,
} from "./query-result";
import { sanitizeSlowQueryTemplate } from "./privacy";
import {
  detectMySqlEngine,
  isMysqlDataLockWaitsSupported,
  isMysqlErrorSummarySupported,
  isMysqlReplicaStatusSupported,
  parseVersionText,
  prefersPerformanceSchemaProcesslist,
} from "./version";

function processlistTable(
  engine: DbEngine,
  version: EngineVersion | null,
): string {
  return prefersPerformanceSchemaProcesslist(engine, version)
    ? "performance_schema.processlist"
    : "information_schema.processlist";
}

function userFilter(alias = ""): string {
  const prefix = alias ? `${alias}.` : "";
  return `${prefix}COMMAND <> 'Daemon' AND COALESCE(${prefix}\`USER\`, '') <> 'system user'`;
}

/**
 * Primary MySQL/MariaDB core query: one SELECT combining performance_schema
 * status/events, session snapshot and InnoDB transaction state.
 * The collector's own session (CONNECTION_ID()) is excluded everywhere.
 */
export function buildMySqlCoreQuery(
  engine: DbEngine,
  version: EngineVersion | null = null,
): string {
  const processlist = processlistTable(engine, version);
  const deadlocksExpr = isMysqlErrorSummarySupported(engine, version)
    ? "(SELECT COALESCE(SUM_ERROR_RAISED, 0) FROM performance_schema.events_errors_summary_global_by_error WHERE ERROR_NUMBER = 1213)"
    : "(SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Innodb_deadlocks')";
  return `SELECT
  @@version AS version_text,
  @@performance_schema AS performance_schema_enabled,
  @@max_connections AS max_connections,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Uptime') AS uptime_sec,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Threads_connected') AS threads_connected,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Threads_running') AS threads_running,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Max_used_connections') AS max_used_connections,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Connections') AS connections_total,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Questions') AS questions,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Queries') AS queries,
  (SELECT COUNT_STAR FROM performance_schema.events_statements_summary_global_by_event_name WHERE EVENT_NAME = 'statement/sql/commit') AS com_commit,
  (SELECT COUNT_STAR FROM performance_schema.events_statements_summary_global_by_event_name WHERE EVENT_NAME = 'statement/sql/rollback') AS com_rollback,
  ${deadlocksExpr} AS deadlocks,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Innodb_buffer_pool_read_requests') AS bp_read_requests,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Innodb_buffer_pool_reads') AS bp_reads,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Innodb_row_lock_current_waits') AS row_lock_current_waits,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Created_tmp_tables') AS created_tmp_tables,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Created_tmp_disk_tables') AS created_tmp_disk_tables,
  (SELECT COUNT(*) FROM ${processlist} WHERE ID <> CONNECTION_ID() AND ${userFilter()}) AS visible_other_threads,
  (SELECT COUNT(*) FROM ${processlist} WHERE ID <> CONNECTION_ID() AND COMMAND = 'Sleep' AND COALESCE(\`USER\`, '') <> 'system user') AS idle_threads,
  (SELECT COUNT(*) FROM ${processlist} WHERE ID <> CONNECTION_ID() AND COMMAND NOT IN ('Sleep', 'Daemon') AND COALESCE(\`USER\`, '') <> 'system user') AS active_threads,
  (SELECT COALESCE(MAX(TIME), 0) FROM ${processlist} WHERE ID <> CONNECTION_ID() AND COMMAND NOT IN ('Sleep', 'Daemon') AND COALESCE(\`USER\`, '') <> 'system user') AS longest_query_sec,
  (SELECT COALESCE(MAX(TIMESTAMPDIFF(SECOND, trx_wait_started, NOW())), 0) FROM information_schema.innodb_trx WHERE trx_state = 'LOCK WAIT' AND trx_mysql_thread_id <> CONNECTION_ID()) AS longest_lock_wait_sec,
  (SELECT COALESCE(MAX(p.TIME), 0) FROM information_schema.innodb_trx t JOIN ${processlist} p ON p.ID = t.trx_mysql_thread_id WHERE t.trx_mysql_thread_id <> CONNECTION_ID() AND p.COMMAND = 'Sleep' AND COALESCE(p.\`USER\`, '') <> 'system user') AS longest_idle_in_trx_sec,
  (SELECT COUNT(*) FROM information_schema.innodb_trx WHERE trx_mysql_thread_id <> CONNECTION_ID()) AS open_trx,
  (SELECT COUNT(*) FROM information_schema.innodb_trx WHERE trx_state = 'LOCK WAIT' AND trx_mysql_thread_id <> CONNECTION_ID()) AS lock_wait_trx,
  (SELECT COALESCE(MAX(TIMESTAMPDIFF(SECOND, trx_started, NOW())), 0) FROM information_schema.innodb_trx WHERE trx_mysql_thread_id <> CONNECTION_ID()) AS longest_trx_sec,
  (SELECT COUNT(*) FROM information_schema.innodb_trx t JOIN ${processlist} p ON p.ID = t.trx_mysql_thread_id WHERE t.trx_mysql_thread_id <> CONNECTION_ID() AND p.COMMAND = 'Sleep' AND COALESCE(p.\`USER\`, '') <> 'system user') AS idle_in_trx`;
}

/**
 * Degraded status source when performance_schema is off or unreadable.
 * SHOW cannot be combined with SELECT, so this is paired with the session
 * snapshot query (2 queries per round in degraded mode).
 */
export function buildMySqlShowStatusQuery(): string {
  return `SHOW GLOBAL STATUS WHERE Variable_name IN (
  'Uptime','Threads_connected','Threads_running','Max_used_connections','Connections',
  'Questions','Queries','Com_commit','Com_rollback',
  'Innodb_buffer_pool_read_requests','Innodb_buffer_pool_reads',
  'Innodb_row_lock_current_waits','Innodb_deadlocks',
  'Created_tmp_tables','Created_tmp_disk_tables'
)`;
}

/**
 * Session snapshot used with SHOW GLOBAL STATUS. includeInnodbTrx requires
 * PROCESS; leave it false when privileges are unknown so the query never fails.
 */
export function buildMySqlSessionSnapshotQuery(
  options: { includeInnodbTrx?: boolean } = {},
): string {
  const includeTrx = options.includeInnodbTrx === true;
  const trxColumns = includeTrx
    ? `,
  (SELECT COUNT(*) FROM information_schema.innodb_trx WHERE trx_mysql_thread_id <> CONNECTION_ID()) AS open_trx,
  (SELECT COUNT(*) FROM information_schema.innodb_trx WHERE trx_state = 'LOCK WAIT' AND trx_mysql_thread_id <> CONNECTION_ID()) AS lock_wait_trx,
  (SELECT COALESCE(MAX(TIMESTAMPDIFF(SECOND, trx_started, NOW())), 0) FROM information_schema.innodb_trx WHERE trx_mysql_thread_id <> CONNECTION_ID()) AS longest_trx_sec,
  (SELECT COUNT(*) FROM information_schema.innodb_trx t JOIN information_schema.processlist p ON p.ID = t.trx_mysql_thread_id WHERE t.trx_mysql_thread_id <> CONNECTION_ID() AND p.COMMAND = 'Sleep' AND COALESCE(p.\`USER\`, '') <> 'system user') AS idle_in_trx,
  (SELECT COALESCE(MAX(TIMESTAMPDIFF(SECOND, trx_wait_started, NOW())), 0) FROM information_schema.innodb_trx WHERE trx_state = 'LOCK WAIT' AND trx_mysql_thread_id <> CONNECTION_ID()) AS longest_lock_wait_sec,
  (SELECT COALESCE(MAX(p.TIME), 0) FROM information_schema.innodb_trx t JOIN information_schema.processlist p ON p.ID = t.trx_mysql_thread_id WHERE t.trx_mysql_thread_id <> CONNECTION_ID() AND p.COMMAND = 'Sleep' AND COALESCE(p.\`USER\`, '') <> 'system user') AS longest_idle_in_trx_sec`
    : "";
  return `SELECT
  @@version AS version_text,
  @@performance_schema AS performance_schema_enabled,
  @@max_connections AS max_connections,
  (SELECT COUNT(*) FROM information_schema.processlist WHERE ID <> CONNECTION_ID() AND ${userFilter()}) AS visible_other_threads,
  (SELECT COUNT(*) FROM information_schema.processlist WHERE ID <> CONNECTION_ID() AND COMMAND = 'Sleep' AND COALESCE(\`USER\`, '') <> 'system user') AS idle_threads,
  (SELECT COUNT(*) FROM information_schema.processlist WHERE ID <> CONNECTION_ID() AND COMMAND NOT IN ('Sleep', 'Daemon') AND COALESCE(\`USER\`, '') <> 'system user') AS active_threads,
  (SELECT COALESCE(MAX(TIME), 0) FROM information_schema.processlist WHERE ID <> CONNECTION_ID() AND COMMAND NOT IN ('Sleep', 'Daemon') AND COALESCE(\`USER\`, '') <> 'system user') AS longest_query_sec${trxColumns}`;
}

/** Slow query digests: normalized DIGEST_TEXT only, never QUERY_SAMPLE_TEXT. */
export function buildMySqlSlowQueriesQuery(engine: DbEngine): string {
  const maxColumn =
    engine === "mariadb"
      ? ""
      : "  ROUND(MAX_TIMER_WAIT / 1e12, 3) AS max_latency_sec,\n";
  return `SELECT
  SCHEMA_NAME AS schema_name,
  DIGEST AS digest,
  LEFT(DIGEST_TEXT, 300) AS digest_text,
  COUNT_STAR AS exec_count,
  ROUND(SUM_TIMER_WAIT / 1e12, 3) AS total_latency_sec,
  ROUND(AVG_TIMER_WAIT / 1e12, 3) AS avg_latency_sec,
${maxColumn}  SUM_ROWS_EXAMINED AS rows_examined,
  SUM_ROWS_SENT AS rows_sent,
  SUM_NO_INDEX_USED AS no_index_used,
  SUM_CREATED_TMP_DISK_TABLES AS tmp_disk_tables,
  SUM_ERRORS AS errors,
  FIRST_SEEN,
  LAST_SEEN
FROM performance_schema.events_statements_summary_by_digest
WHERE DIGEST IS NOT NULL
  AND DIGEST_TEXT IS NOT NULL
  AND DIGEST_TEXT NOT LIKE '%performance_schema%'
  AND (DIGEST_TEXT LIKE 'SELECT %' OR DIGEST_TEXT LIKE 'INSERT %' OR DIGEST_TEXT LIKE 'UPDATE %' OR DIGEST_TEXT LIKE 'DELETE %' OR DIGEST_TEXT LIKE 'REPLACE %' OR DIGEST_TEXT LIKE 'WITH %')
ORDER BY SUM_TIMER_WAIT DESC
LIMIT 20`;
}

/** Hourly capacity: all visible user schemas + top 30 tables in one SELECT. */
export function buildMySqlCapacityQuery(): string {
  return `SELECT * FROM (
  SELECT
    'database' AS kind,
    d.schema_name,
    NULL AS table_name,
    d.size_bytes,
    NULL AS data_bytes,
    NULL AS index_bytes,
    d.free_bytes,
    NULL AS est_rows,
    NULL AS engine,
    d.table_count
  FROM (
    SELECT
      TABLE_SCHEMA AS schema_name,
      SUM(DATA_LENGTH + INDEX_LENGTH) AS size_bytes,
      SUM(DATA_FREE) AS free_bytes,
      COUNT(*) AS table_count
    FROM information_schema.tables
    WHERE TABLE_SCHEMA NOT IN ('mysql', 'information_schema', 'performance_schema', 'sys')
    GROUP BY TABLE_SCHEMA
    ORDER BY SUM(DATA_LENGTH + INDEX_LENGTH) DESC
  ) d
  UNION ALL
  SELECT
    'table' AS kind,
    t.TABLE_SCHEMA AS schema_name,
    t.TABLE_NAME AS table_name,
    t.DATA_LENGTH + t.INDEX_LENGTH AS size_bytes,
    t.DATA_LENGTH AS data_bytes,
    t.INDEX_LENGTH AS index_bytes,
    t.DATA_FREE AS free_bytes,
    t.TABLE_ROWS AS est_rows,
    t.ENGINE AS engine,
    NULL AS table_count
  FROM (
    SELECT TABLE_SCHEMA, TABLE_NAME, DATA_LENGTH, INDEX_LENGTH, DATA_FREE, TABLE_ROWS, ENGINE
    FROM information_schema.tables
    WHERE TABLE_SCHEMA NOT IN ('mysql', 'information_schema', 'performance_schema', 'sys')
    ORDER BY DATA_LENGTH + INDEX_LENGTH DESC
    LIMIT 30
  ) t
) combined
ORDER BY kind, size_bytes DESC`;
}

/** Conditional query, run only when core reports lock waiters. */
export function buildMySqlLockChainQuery(
  engine: DbEngine,
  version: EngineVersion | null = null,
): string {
  if (isMysqlDataLockWaitsSupported(engine, version)) {
    return `SELECT
  r.trx_id AS waiting_trx_id,
  r.trx_mysql_thread_id AS waiting_thread,
  TIMESTAMPDIFF(SECOND, r.trx_wait_started, NOW()) AS wait_sec,
  rl.OBJECT_SCHEMA AS waiting_schema,
  rl.OBJECT_NAME AS waiting_table,
  b.trx_id AS blocking_trx_id,
  b.trx_mysql_thread_id AS blocking_thread,
  TIMESTAMPDIFF(SECOND, b.trx_started, NOW()) AS blocking_trx_sec
FROM performance_schema.data_lock_waits w
JOIN information_schema.innodb_trx r ON r.trx_id = w.REQUESTING_ENGINE_TRANSACTION_ID
JOIN information_schema.innodb_trx b ON b.trx_id = w.BLOCKING_ENGINE_TRANSACTION_ID
LEFT JOIN performance_schema.data_locks rl ON rl.ENGINE_LOCK_ID = w.REQUESTING_ENGINE_LOCK_ID
ORDER BY wait_sec DESC
LIMIT 20`;
  }
  return `SELECT
  r.trx_id AS waiting_trx_id,
  r.trx_mysql_thread_id AS waiting_thread,
  TIMESTAMPDIFF(SECOND, r.trx_wait_started, NOW()) AS wait_sec,
  rl.lock_table AS waiting_table,
  rl.lock_mode AS waiting_lock_mode,
  b.trx_id AS blocking_trx_id,
  b.trx_mysql_thread_id AS blocking_thread,
  TIMESTAMPDIFF(SECOND, b.trx_started, NOW()) AS blocking_trx_sec
FROM information_schema.innodb_lock_waits w
JOIN information_schema.innodb_trx r ON r.trx_id = w.requesting_trx_id
JOIN information_schema.innodb_trx b ON b.trx_id = w.blocking_trx_id
LEFT JOIN information_schema.innodb_locks rl ON rl.lock_id = w.requested_lock_id
ORDER BY wait_sec DESC
LIMIT 20`;
}

/** Probe hourly (or every round once replication is detected). */
export function buildMySqlReplicationQuery(
  engine: DbEngine,
  version: EngineVersion | null = null,
): string {
  return isMysqlReplicaStatusSupported(engine, version)
    ? "SHOW REPLICA STATUS"
    : "SHOW SLAVE STATUS";
}

/**
 * Collector session handling: CONNECTION_ID() is excluded from processlist
 * and innodb_trx subqueries. connections_used subtracts our own connection
 * from Threads_connected, so it does not include the collector session.
 *
 * The core query reads information_schema.innodb_trx, which per MySQL docs
 * requires the PROCESS privilege; a successful result therefore already
 * proves PROCESS is available, so we do not clear session metrics based on a
 * transient count mismatch between two subqueries.
 */
export function parseMySqlCore(
  result: DbxQueryResult,
  engine: DbEngine,
): ParsedCore {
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
        engine,
        versionText: null,
        version: null,
        isStandby: null,
        pgStatStatements: null,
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

  const versionText = toStringValue(record.version_text);
  const version = parseVersionText(versionText);
  const detectedEngine = detectMySqlEngine(versionText, engine);
  const performanceSchemaEnabled = toBoolean(
    record.performance_schema_enabled,
  );
  if (performanceSchemaEnabled === false) {
    limitations.push(LIMITATION_CODES.performanceSchemaDisabled);
  }

  const threadsConnected = toNumber(record.threads_connected);
  const uptimeSec = toNumber(record.uptime_sec);
  metrics.uptime_sec = uptimeSec;
  metrics.connections_max = toNumber(record.max_connections);
  metrics.connections_used =
    threadsConnected !== null ? Math.max(threadsConnected - 1, 0) : null;
  metrics.sessions_active = toNumber(record.active_threads);
  metrics.sessions_idle = toNumber(record.idle_threads);
  metrics.sessions_idle_in_tx = toNumber(record.idle_in_trx);
  metrics.longest_query_sec = toNumber(record.longest_query_sec);
  metrics.longest_tx_sec = toNumber(record.longest_trx_sec);
  longestLockWaitSec = toNumber(record.longest_lock_wait_sec);
  longestIdleInTxSec = toNumber(record.longest_idle_in_trx_sec);
  const lockWaitTrx = toNumber(record.lock_wait_trx);
  const rowLockWaits = toNumber(record.row_lock_current_waits);
  metrics.lock_waiters = lockWaitTrx !== null ? lockWaitTrx : rowLockWaits;

  const readRequests = toNumber(record.bp_read_requests);
  const reads = toNumber(record.bp_reads);
  counters.uptimeSec = uptimeSec;
  counters.commits = toNumber(record.com_commit);
  counters.rollbacks = toNumber(record.com_rollback);
  counters.queryCalls = toNumber(record.questions);
  counters.cacheHits =
    readRequests !== null && reads !== null
      ? Math.max(readRequests - reads, 0)
      : null;
  counters.cacheMisses = reads;
  counters.tmpTables = toNumber(record.created_tmp_tables);
  counters.tmpDiskTables = toNumber(record.created_tmp_disk_tables);
  counters.deadlocks = toNumber(record.deadlocks);
  if (counters.deadlocks === null) {
    limitations.push(LIMITATION_CODES.deadlocksCounterUnavailable);
  }
  if (truncated) limitations.push(LIMITATION_CODES.resultTruncated);

  const capabilities: EngineCapabilities = {
    engine: detectedEngine,
    versionText,
    version,
    isStandby: null,
    pgStatStatements: null,
    performanceSchemaEnabled,
    slowQueriesUsable: performanceSchemaEnabled === true,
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

/** True when the primary P_S query cannot supply reliable core counters. */
export function needsMySqlShowFallback(parsed: ParsedCore): boolean {
  return (
    parsed.capabilities.performanceSchemaEnabled === false ||
    parsed.counters.commits === null ||
    parsed.counters.queryCalls === null
  );
}

export interface ParsedMySqlShowStatus {
  metrics: PartialMetricValues;
  counters: CounterSample;
  responseMs: number | null;
  threadsConnected: number | null;
  truncated: boolean;
  limitations: LimitationCode[];
}

export function parseMySqlShowStatus(
  result: DbxQueryResult,
): ParsedMySqlShowStatus {
  const variables = new Map<string, unknown>();
  for (const record of toRecords(result)) {
    const name = toStringValue(record.variable_name);
    if (name) {
      variables.set(name.toLowerCase(), record.value);
    }
  }
  const variableNumber = (name: string): number | null =>
    toNumber(variables.get(name.toLowerCase()));
  const limitations: LimitationCode[] = [];
  const truncated = resultTruncated(result);
  const threadsConnected = variableNumber("Threads_connected");
  const uptime = variableNumber("Uptime");
  const readRequests = variableNumber("Innodb_buffer_pool_read_requests");
  const reads = variableNumber("Innodb_buffer_pool_reads");
  const deadlocks = variableNumber("Innodb_deadlocks");
  if (deadlocks === null) {
    limitations.push(LIMITATION_CODES.deadlocksCounterUnavailable);
  }
  if (truncated) limitations.push(LIMITATION_CODES.resultTruncated);

  const metrics: PartialMetricValues = {
    response_ms: resultExecutionMs(result),
    uptime_sec: uptime,
    connections_used:
      threadsConnected !== null ? Math.max(threadsConnected - 1, 0) : null,
    connections_max: null,
    sessions_active: null,
    sessions_idle: null,
    sessions_idle_in_tx: null,
    longest_tx_sec: null,
    longest_query_sec: null,
    lock_waiters: variableNumber("Innodb_row_lock_current_waits"),
  };
  const counters = emptyCounterSample();
  counters.uptimeSec = uptime;
  counters.commits = variableNumber("Com_commit");
  counters.rollbacks = variableNumber("Com_rollback");
  counters.queryCalls = variableNumber("Questions");
  counters.cacheHits =
    readRequests !== null && reads !== null
      ? Math.max(readRequests - reads, 0)
      : null;
  counters.cacheMisses = reads;
  counters.tmpTables = variableNumber("Created_tmp_tables");
  counters.tmpDiskTables = variableNumber("Created_tmp_disk_tables");
  counters.deadlocks = deadlocks;

  return {
    metrics,
    counters,
    responseMs: resultExecutionMs(result),
    threadsConnected,
    truncated,
    limitations,
  };
}

export interface ParsedMySqlSessionSnapshot {
  metrics: PartialMetricValues;
  capabilities: EngineCapabilities;
  responseMs: number | null;
  visibleOtherThreads: number | null;
  maxConnections: number | null;
  lockWaitTrx: number | null;
  longestTxSec: number | null;
  longestLockWaitSec: number | null;
  longestIdleInTxSec: number | null;
  truncated: boolean;
  limitations: LimitationCode[];
}

export function parseMySqlSessionSnapshot(
  result: DbxQueryResult,
  engine: DbEngine,
): ParsedMySqlSessionSnapshot {
  const record = firstRecord(result);
  const truncated = resultTruncated(result);
  const limitations: LimitationCode[] = [];
  if (!record) {
    if (truncated) limitations.push(LIMITATION_CODES.resultTruncated);
    return {
      metrics: {
        response_ms: resultExecutionMs(result),
        sessions_active: null,
        sessions_idle: null,
        sessions_idle_in_tx: null,
        longest_tx_sec: null,
        longest_query_sec: null,
        lock_waiters: null,
      },
      capabilities: {
        engine,
        versionText: null,
        version: null,
        isStandby: null,
        pgStatStatements: null,
        performanceSchemaEnabled: null,
        slowQueriesUsable: false,
        limitations: [...limitations],
      },
      responseMs: resultExecutionMs(result),
      visibleOtherThreads: null,
      maxConnections: null,
      lockWaitTrx: null,
      longestTxSec: null,
      longestLockWaitSec: null,
      longestIdleInTxSec: null,
      truncated,
      limitations,
    };
  }

  const versionText = toStringValue(record.version_text);
  const version = parseVersionText(versionText);
  const detectedEngine = detectMySqlEngine(versionText, engine);
  const performanceSchemaEnabled = toBoolean(
    record.performance_schema_enabled,
  );
  if (performanceSchemaEnabled === false) {
    limitations.push(LIMITATION_CODES.performanceSchemaDisabled);
  }
  const hasTrxColumns =
    "open_trx" in record || "longest_trx_sec" in record || "idle_in_trx" in record;
  if (!hasTrxColumns) {
    limitations.push(LIMITATION_CODES.sessionTxDetailsUnavailable);
  }
  if (truncated) limitations.push(LIMITATION_CODES.resultTruncated);

  const lockWaitTrx = toNumber(record.lock_wait_trx);
  const longestLockWaitSec = hasTrxColumns ? toNumber(record.longest_lock_wait_sec) : null;
  const longestIdleInTxSec = hasTrxColumns ? toNumber(record.longest_idle_in_trx_sec) : null;
  const metrics: PartialMetricValues = {
    response_ms: resultExecutionMs(result),
    sessions_active: toNumber(record.active_threads),
    sessions_idle: toNumber(record.idle_threads),
    sessions_idle_in_tx: hasTrxColumns
      ? toNumber(record.idle_in_trx)
      : null,
    longest_tx_sec: hasTrxColumns ? toNumber(record.longest_trx_sec) : null,
    longest_query_sec: toNumber(record.longest_query_sec),
    lock_waiters: lockWaitTrx,
  };
  const capabilities: EngineCapabilities = {
    engine: detectedEngine,
    versionText,
    version,
    isStandby: null,
    pgStatStatements: null,
    performanceSchemaEnabled,
    slowQueriesUsable: performanceSchemaEnabled === true,
    limitations: [...limitations],
  };

  return {
    metrics,
    capabilities,
    responseMs: resultExecutionMs(result),
    visibleOtherThreads: toNumber(record.visible_other_threads),
    maxConnections: toNumber(record.max_connections),
    lockWaitTrx,
    longestTxSec: hasTrxColumns ? toNumber(record.longest_trx_sec) : null,
    longestLockWaitSec,
    longestIdleInTxSec,
    truncated,
    limitations,
  };
}

export function combineMySqlDegradedCore(
  show: ParsedMySqlShowStatus,
  session: ParsedMySqlSessionSnapshot,
): ParsedCore {
  const limitationSet = new Set<LimitationCode>([
    ...show.limitations,
    ...session.limitations,
  ]);
  const metrics: PartialMetricValues = {
    ...show.metrics,
    ...session.metrics,
  };
  metrics.response_ms = show.responseMs ?? session.responseMs;
  metrics.connections_max = session.maxConnections;
  metrics.lock_waiters =
    session.lockWaitTrx ?? show.metrics.lock_waiters ?? null;

  // Degraded path: allow a difference of 1 thread between the two queries
  // before treating the processlist as restricted (no PROCESS privilege).
  const restricted =
    session.visibleOtherThreads !== null &&
    show.threadsConnected !== null &&
    session.visibleOtherThreads < Math.max(show.threadsConnected - 2, 0);
  let longestLockWaitSec = session.longestLockWaitSec ?? null;
  let longestIdleInTxSec = session.longestIdleInTxSec ?? null;
  if (restricted) {
    limitationSet.add(LIMITATION_CODES.processPrivilegeMissing);
    metrics.sessions_active = null;
    metrics.sessions_idle = null;
    metrics.sessions_idle_in_tx = null;
    metrics.longest_query_sec = null;
    longestLockWaitSec = null;
    longestIdleInTxSec = null;
  }

  const limitations = Array.from(limitationSet);
  const capabilities: EngineCapabilities = {
    ...session.capabilities,
    limitations: [...limitations],
  };
  const truncated = show.truncated || session.truncated;
  return {
    metrics,
    counters: { ...show.counters, uptimeSec: show.counters.uptimeSec },
    capabilities,
    limitations,
    selfExcluded: true,
    longestLockWaitSec,
    longestIdleInTxSec,
    truncated,
  };
}

export function parseMySqlSlowQueries(
  result: DbxQueryResult,
  engine: DbEngine = "mysql",
): ParsedSlowQueries {
  const entries: SlowQueryEntry[] = [];
  let filteredOut = 0;
  for (const record of toRecords(result)) {
    const template = sanitizeSlowQueryTemplate(
      toStringValue(record.digest_text) ?? "",
      { engine },
    );
    if (template === null) {
      filteredOut += 1;
      continue;
    }
    const totalSec = toNumber(record.total_latency_sec);
    const avgSec = toNumber(record.avg_latency_sec);
    const maxSec = toNumber(record.max_latency_sec);
    const schemaName = toStringValue(record.schema_name);
    entries.push({
      queryId: null,
      digest: toStringValue(record.digest),
      template,
      databaseName: schemaName,
      schemaName,
      calls: toNumber(record.exec_count),
      totalTimeMs: totalSec === null ? null : totalSec * 1000,
      meanTimeMs: avgSec === null ? null : avgSec * 1000,
      maxTimeMs: maxSec === null ? null : maxSec * 1000,
      rows: null,
      rowsExamined: toNumber(record.rows_examined),
      rowsSent: toNumber(record.rows_sent),
      blocksHit: null,
      blocksRead: null,
      tempBlocksWritten: null,
      tempDiskTables: toNumber(record.tmp_disk_tables),
      noIndexUsed: toNumber(record.no_index_used),
      errors: toNumber(record.errors),
      firstSeen: toStringValue(record.first_seen),
      lastSeen: toStringValue(record.last_seen),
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

export function parseMySqlCapacity(result: DbxQueryResult): ParsedCapacity {
  const databases: ParsedCapacity["databases"] = [];
  const tables: ParsedCapacity["tables"] = [];
  for (const record of toRecords(result)) {
    const kind = (toStringValue(record.kind) ?? "").toLowerCase();
    if (kind === "database") {
      const name = toStringValue(record.schema_name);
      const sizeBytes = toNumber(record.size_bytes);
      if (name === null || sizeBytes === null) continue;
      databases.push({
        name,
        sizeBytes,
        freeBytes: toNumber(record.free_bytes),
        tableCount: toNumber(record.table_count),
        isCurrent: null,
      });
    } else if (kind === "table") {
      const schema = toStringValue(record.schema_name);
      const table = toStringValue(record.table_name);
      const totalBytes = toNumber(record.size_bytes);
      if (schema === null || table === null || totalBytes === null) continue;
      tables.push({
        database: schema,
        schema,
        table,
        totalBytes,
        dataBytes: toNumber(record.data_bytes),
        indexBytes: toNumber(record.index_bytes),
        freeBytes: toNumber(record.free_bytes),
        estimatedRows: toNumber(record.est_rows),
        deadRows: null,
        deadRatio: null,
        lastVacuum: null,
        lastAnalyze: null,
        engine: toStringValue(record.engine),
      });
    }
  }
  const totalSizeBytes =
    databases.length === 0
      ? null
      : databases.reduce((sum, entry) => sum + entry.sizeBytes, 0);
  const truncated = resultTruncated(result);
  return {
    metrics: { total_size_bytes: totalSizeBytes },
    totalSizeBytes,
    databases,
    tables,
    truncated,
    limitations: truncated ? [LIMITATION_CODES.resultTruncated] : [],
  };
}

export function parseMySqlLockChains(
  result: DbxQueryResult,
): ParsedLockChains {
  const entries: LockChainEntry[] = [];
  for (const record of toRecords(result)) {
    entries.push({
      waitingPid: null,
      waitingThread: toNumber(record.waiting_thread),
      waitingTrxId: toStringValue(record.waiting_trx_id),
      waitingUser: null,
      waitingDatabase: null,
      waitingApplication: null,
      waitingState: null,
      waitingSchema: toStringValue(record.waiting_schema),
      waitingTable: toStringValue(record.waiting_table),
      waitingLockMode: toStringValue(record.waiting_lock_mode),
      waitEventType: null,
      waitEvent: null,
      waitSec: toNumber(record.wait_sec),
      waitingTxSec: null,
      blockingPids: [],
      blockingThread: toNumber(record.blocking_thread),
      blockingTrxId: toStringValue(record.blocking_trx_id),
      blockingTxSec: toNumber(record.blocking_trx_sec),
    });
  }
  const truncated = resultTruncated(result);
  return {
    entries,
    truncated,
    limitations: truncated ? [LIMITATION_CODES.resultTruncated] : [],
  };
}

function pickColumn(record: RowRecord, names: string[]): unknown {
  for (const name of names) {
    const value = record[name];
    if (value !== null && value !== undefined) {
      return value;
    }
  }
  return null;
}

function parseRunningState(value: unknown): boolean | null {
  const text = toStringValue(value);
  if (text === null) return null;
  return text.trim().toLowerCase() === "yes";
}

export function parseMySqlReplication(
  result: DbxQueryResult,
): ParsedReplication {
  const entries: ReplicationEntry[] = [];
  for (const record of toRecords(result)) {
    const ioRunning = parseRunningState(
      pickColumn(record, ["replica_io_running", "slave_io_running"]),
    );
    const sqlRunning = parseRunningState(
      pickColumn(record, ["replica_sql_running", "slave_sql_running"]),
    );
    const lagSec = toNumber(
      pickColumn(record, [
        "seconds_behind_source",
        "seconds_behind_master",
      ]),
    );
    const ioErrorText = toStringValue(record.last_io_error);
    const sqlErrorText = toStringValue(record.last_sql_error);
    entries.push({
      channel: toStringValue(
        pickColumn(record, ["channel_name", "connection_name"]),
      ),
      applicationName: null,
      state: null,
      syncState: null,
      ioRunning,
      sqlRunning,
      stopped: ioRunning === false || sqlRunning === false,
      lagSec,
      sentLagBytes: null,
      replayLagBytes: null,
      caughtUp: null,
      replayPaused: null,
      ioError: ioErrorText !== null && ioErrorText.trim() !== "",
      sqlError: sqlErrorText !== null && sqlErrorText.trim() !== "",
    });
  }
  const truncated = resultTruncated(result);
  const limitations: LimitationCode[] = truncated
    ? [LIMITATION_CODES.resultTruncated]
    : [];
  if (entries.length === 0) {
    return {
      metrics: { replication_lag_sec: null },
      configured: false,
      isStandby: false,
      state: "not_configured",
      lagSec: null,
      entries,
      truncated,
      limitations,
    };
  }
  const allHealthy = entries.every(
    (entry) => entry.ioRunning === true && entry.sqlRunning === true,
  );
  const numericLags = entries
    .map((entry) => entry.lagSec)
    .filter((value): value is number => value !== null);
  const lagSec = numericLags.length > 0 ? Math.max(...numericLags) : null;
  return {
    metrics: { replication_lag_sec: lagSec },
    configured: true,
    isStandby: false,
    state: allHealthy ? "replicating" : "stopped",
    lagSec,
    entries,
    truncated,
    limitations,
  };
}
