import { describe, expect, it } from "vitest";
import {
  LIMITATION_CODES,
  buildMySqlCapacityQuery,
  buildMySqlCoreQuery,
  buildMySqlLockChainQuery,
  buildMySqlReplicationQuery,
  buildMySqlSessionSnapshotQuery,
  buildMySqlShowStatusQuery,
  buildMySqlSlowQueriesQuery,
  combineMySqlDegradedCore,
  needsMySqlShowFallback,
  parseMySqlCapacity,
  parseMySqlCore,
  parseMySqlLockChains,
  parseMySqlReplication,
  parseMySqlSessionSnapshot,
  parseMySqlShowStatus,
  parseMySqlSlowQueries,
  type DbxQueryResult,
  type EngineVersion,
} from "../../src/metrics/index";

function makeResult(
  columns: string[],
  rows: unknown[][],
  extra: Partial<DbxQueryResult> = {},
): DbxQueryResult {
  return {
    columns,
    rows,
    execution_time_ms: 9,
    truncated: false,
    ...extra,
  };
}

function version(major: number, minor: number, patch: number): EngineVersion {
  return { major, minor, patch, raw: `${major}.${minor}.${patch}` };
}

const coreColumns = [
  "version_text",
  "performance_schema_enabled",
  "max_connections",
  "uptime_sec",
  "threads_connected",
  "threads_running",
  "max_used_connections",
  "connections_total",
  "questions",
  "queries",
  "com_commit",
  "com_rollback",
  "deadlocks",
  "bp_read_requests",
  "bp_reads",
  "row_lock_current_waits",
  "created_tmp_tables",
  "created_tmp_disk_tables",
  "visible_other_threads",
  "idle_threads",
  "active_threads",
  "longest_query_sec",
  "open_trx",
  "lock_wait_trx",
  "longest_trx_sec",
  "idle_in_trx",
];

function coreRow(overrides: Record<string, unknown> = {}): unknown[] {
  const defaults: Record<string, unknown> = {
    version_text: "8.0.39",
    performance_schema_enabled: "1",
    max_connections: "200",
    uptime_sec: "7200",
    threads_connected: "6",
    threads_running: "3",
    max_used_connections: "10",
    connections_total: "100",
    questions: "5000",
    queries: "8000",
    com_commit: "100",
    com_rollback: "5",
    deadlocks: "2",
    bp_read_requests: "1000",
    bp_reads: "50",
    row_lock_current_waits: "1",
    created_tmp_tables: "20",
    created_tmp_disk_tables: "3",
    visible_other_threads: "5",
    idle_threads: "3",
    active_threads: "2",
    longest_query_sec: "7",
    open_trx: "1",
    lock_wait_trx: "1",
    longest_trx_sec: "90",
    idle_in_trx: "1",
  };
  return coreColumns.map((column) =>
    Object.prototype.hasOwnProperty.call(overrides, column)
      ? overrides[column]
      : defaults[column],
  );
}

describe("MySQL query builders", () => {
  it("uses performance_schema tables and excludes the collector session for MySQL 8", () => {
    const sql = buildMySqlCoreQuery("mysql", version(8, 0, 39));
    expect(sql).toContain("performance_schema.global_status");
    expect(sql).toContain("performance_schema.processlist");
    expect(sql).toContain("events_errors_summary_global_by_error");
    expect(sql).toContain("statement/sql/commit");
    expect(sql).toContain("ID <> CONNECTION_ID()");
    expect(sql).toContain("trx_mysql_thread_id <> CONNECTION_ID()");
    expect(sql).not.toContain("FROM information_schema.processlist");
  });

  it("branches to information_schema.processlist and legacy deadlock source on 5.7", () => {
    const sql = buildMySqlCoreQuery("mysql", version(5, 7, 44));
    expect(sql).toContain("FROM information_schema.processlist");
    expect(sql).not.toContain("events_errors_summary_global_by_error");
    expect(sql).toContain("Innodb_deadlocks");
  });

  it("builds a conservative MariaDB core query without MySQL 8-only error tables", () => {
    const sql = buildMySqlCoreQuery("mariadb", version(10, 11, 6));
    expect(sql).toContain("FROM information_schema.processlist");
    expect(sql).not.toContain("events_errors_summary_global_by_error");
    expect(sql).toContain("Innodb_deadlocks");
  });

  it("builds SHOW fallback and session snapshot variants", () => {
    const show = buildMySqlShowStatusQuery();
    expect(show).toContain("SHOW GLOBAL STATUS WHERE Variable_name IN");
    expect(show).toContain("'Questions'");

    const safe = buildMySqlSessionSnapshotQuery();
    expect(safe).toContain("@@version");
    expect(safe).toContain("@@max_connections");
    expect(safe).not.toContain("innodb_trx");

    const withTrx = buildMySqlSessionSnapshotQuery({ includeInnodbTrx: true });
    expect(withTrx).toContain("information_schema.innodb_trx");
    expect(withTrx).toContain("lock_wait_trx");
  });

  it("builds slow query digests without raw SQL columns", () => {
    const mysqlSql = buildMySqlSlowQueriesQuery("mysql");
    expect(mysqlSql).toContain("MAX_TIMER_WAIT");
    expect(mysqlSql).toContain("LEFT(DIGEST_TEXT, 300)");
    expect(mysqlSql).not.toContain("QUERY_SAMPLE_TEXT");
    expect(mysqlSql).not.toContain("SQL_TEXT");

    const mariaSql = buildMySqlSlowQueriesQuery("mariadb");
    expect(mariaSql).not.toContain("MAX_TIMER_WAIT");
    expect(mariaSql).toContain("SUM_TIMER_WAIT");
  });

  it("builds capacity, lock chain and replication queries with version branches", () => {
    const capacity = buildMySqlCapacityQuery();
    expect(capacity).toContain("information_schema.tables");
    expect(capacity).toContain("UNION ALL");
    expect(capacity).not.toContain("LIMIT 50");

    const modernLocks = buildMySqlLockChainQuery("mysql", version(8, 0, 39));
    expect(modernLocks).toContain("performance_schema.data_lock_waits");
    expect(modernLocks).not.toContain("LOCK_DATA");

    const legacyLocks = buildMySqlLockChainQuery("mysql", version(5, 7, 44));
    expect(legacyLocks).toContain("information_schema.innodb_lock_waits");
    expect(legacyLocks).not.toContain("data_lock_waits");
    expect(legacyLocks).not.toContain("LOCK_DATA");

    const mariaLocks = buildMySqlLockChainQuery("mariadb", version(10, 11, 6));
    expect(mariaLocks).toContain("information_schema.innodb_lock_waits");

    expect(buildMySqlReplicationQuery("mysql", version(8, 0, 22))).toBe(
      "SHOW REPLICA STATUS",
    );
    expect(buildMySqlReplicationQuery("mysql", version(8, 0, 21))).toBe(
      "SHOW SLAVE STATUS",
    );
    expect(buildMySqlReplicationQuery("mysql", version(8, 4, 0))).toBe(
      "SHOW REPLICA STATUS",
    );
    expect(buildMySqlReplicationQuery("mariadb", version(10, 5, 1))).toBe(
      "SHOW REPLICA STATUS",
    );
    expect(buildMySqlReplicationQuery("mariadb", version(10, 5, 0))).toBe(
      "SHOW SLAVE STATUS",
    );
  });
});

describe("parseMySqlCore", () => {
  it("parses string-encoded numbers and derives cache hits", () => {
    const parsed = parseMySqlCore(
      makeResult(coreColumns, [coreRow()]),
      "mysql",
    );
    expect(parsed.metrics.response_ms).toBe(9);
    expect(parsed.metrics.uptime_sec).toBe(7200);
    expect(parsed.metrics.connections_used).toBe(5);
    expect(parsed.metrics.connections_max).toBe(200);
    expect(parsed.metrics.sessions_active).toBe(2);
    expect(parsed.metrics.sessions_idle).toBe(3);
    expect(parsed.metrics.sessions_idle_in_tx).toBe(1);
    expect(parsed.metrics.longest_tx_sec).toBe(90);
    expect(parsed.metrics.longest_query_sec).toBe(7);
    expect(parsed.metrics.lock_waiters).toBe(1);

    expect(parsed.counters.commits).toBe(100);
    expect(parsed.counters.rollbacks).toBe(5);
    expect(parsed.counters.queryCalls).toBe(5000);
    expect(parsed.counters.cacheHits).toBe(950);
    expect(parsed.counters.cacheMisses).toBe(50);
    expect(parsed.counters.tmpTables).toBe(20);
    expect(parsed.counters.tmpDiskTables).toBe(3);
    expect(parsed.counters.deadlocks).toBe(2);

    expect(parsed.capabilities).toMatchObject({
      engine: "mysql",
      performanceSchemaEnabled: true,
      slowQueriesUsable: true,
    });
    expect(parsed.capabilities.version).toMatchObject({
      major: 8,
      minor: 0,
      patch: 39,
    });
    expect(parsed.limitations).toEqual([]);
    expect(parsed.selfExcluded).toBe(true);
  });

  it("detects MariaDB from version text even when the connection says mysql", () => {
    const parsed = parseMySqlCore(
      makeResult(coreColumns, [
        coreRow({ version_text: "10.11.6-MariaDB" }),
      ]),
      "mysql",
    );
    expect(parsed.capabilities.engine).toBe("mariadb");
    expect(parsed.capabilities.version).toMatchObject({
      major: 10,
      minor: 11,
      patch: 6,
    });
  });

  it("flags disabled performance_schema", () => {
    const parsed = parseMySqlCore(
      makeResult(coreColumns, [
        coreRow({ performance_schema_enabled: "0" }),
      ]),
      "mysql",
    );
    expect(parsed.capabilities.performanceSchemaEnabled).toBe(false);
    expect(parsed.capabilities.slowQueriesUsable).toBe(false);
    expect(parsed.limitations).toContain(
      LIMITATION_CODES.performanceSchemaDisabled,
    );
  });

  it("does not clear session metrics on a transient count mismatch when the core query succeeded", () => {
    const parsed = parseMySqlCore(
      makeResult(coreColumns, [
        coreRow({
          threads_connected: "6",
          visible_other_threads: "1",
          active_threads: "2",
          idle_threads: "3",
          idle_in_trx: "1",
          longest_query_sec: "7",
        }),
      ]),
      "mysql",
    );
    // innodb_trx in the core query already requires PROCESS, so a successful
    // result must not be treated as missing PROCESS.
    expect(parsed.limitations).not.toContain(
      LIMITATION_CODES.processPrivilegeMissing,
    );
    expect(parsed.metrics.connections_used).toBe(5);
    expect(parsed.metrics.sessions_active).toBe(2);
    expect(parsed.metrics.sessions_idle).toBe(3);
    expect(parsed.metrics.sessions_idle_in_tx).toBe(1);
    expect(parsed.metrics.longest_query_sec).toBe(7);
    expect(parsed.metrics.longest_tx_sec).toBe(90);
  });

  it("marks unavailable deadlock counters instead of reporting zero", () => {
    const parsed = parseMySqlCore(
      makeResult(coreColumns, [coreRow({ deadlocks: null })]),
      "mariadb",
    );
    expect(parsed.counters.deadlocks).toBeNull();
    expect(parsed.limitations).toContain(
      LIMITATION_CODES.deadlocksCounterUnavailable,
    );
  });

  it("tolerates empty results", () => {
    const parsed = parseMySqlCore(makeResult(coreColumns, []), "mysql");
    expect(parsed.metrics.connections_used).toBeNull();
    expect(parsed.capabilities.version).toBeNull();
    expect(parsed.counters.commits).toBeNull();
    expect(needsMySqlShowFallback(parsed)).toBe(true);
  });

  it("does not request SHOW fallback when the P_S core is complete", () => {
    const parsed = parseMySqlCore(
      makeResult(coreColumns, [coreRow()]),
      "mysql",
    );
    expect(needsMySqlShowFallback(parsed)).toBe(false);
  });
});

describe("MySQL degraded SHOW GLOBAL STATUS path", () => {
  const showColumns = ["Variable_name", "Value"];
  const showRows = [
    ["Uptime", "3600"],
    ["Threads_connected", "4"],
    ["Threads_running", "2"],
    ["Max_used_connections", "6"],
    ["Questions", "900"],
    ["Com_commit", "10"],
    ["Com_rollback", "1"],
    ["Innodb_buffer_pool_read_requests", "500"],
    ["Innodb_buffer_pool_reads", "20"],
    ["Innodb_row_lock_current_waits", "2"],
    ["Created_tmp_tables", "5"],
    ["Created_tmp_disk_tables", "1"],
  ];
  const sessionColumns = [
    "version_text",
    "performance_schema_enabled",
    "max_connections",
    "visible_other_threads",
    "idle_threads",
    "active_threads",
    "longest_query_sec",
  ];

  it("parses SHOW GLOBAL STATUS rows into metrics and counters", () => {
    const show = parseMySqlShowStatus(makeResult(showColumns, showRows));
    expect(show.metrics.uptime_sec).toBe(3600);
    expect(show.metrics.connections_used).toBe(3);
    expect(show.metrics.lock_waiters).toBe(2);
    expect(show.counters.commits).toBe(10);
    expect(show.counters.rollbacks).toBe(1);
    expect(show.counters.queryCalls).toBe(900);
    expect(show.counters.cacheHits).toBe(480);
    expect(show.counters.cacheMisses).toBe(20);
    expect(show.counters.tmpTables).toBe(5);
    expect(show.counters.tmpDiskTables).toBe(1);
    expect(show.counters.deadlocks).toBeNull();
    expect(show.limitations).toContain(
      LIMITATION_CODES.deadlocksCounterUnavailable,
    );
    expect(show.threadsConnected).toBe(4);
  });

  it("combines SHOW status with a processlist-only session snapshot", () => {
    const show = parseMySqlShowStatus(makeResult(showColumns, showRows));
    const session = parseMySqlSessionSnapshot(
      makeResult(sessionColumns, [
        ["8.0.39", "0", "150", "3", "2", "1", "5"],
      ]),
      "mysql",
    );
    expect(session.capabilities.performanceSchemaEnabled).toBe(false);
    expect(session.limitations).toContain(
      LIMITATION_CODES.performanceSchemaDisabled,
    );
    expect(session.limitations).toContain(
      LIMITATION_CODES.sessionTxDetailsUnavailable,
    );
    expect(session.metrics.sessions_idle_in_tx).toBeNull();

    const combined = combineMySqlDegradedCore(show, session);
    expect(combined.metrics.connections_used).toBe(3);
    expect(combined.metrics.connections_max).toBe(150);
    expect(combined.metrics.sessions_active).toBe(1);
    expect(combined.metrics.sessions_idle).toBe(2);
    expect(combined.metrics.sessions_idle_in_tx).toBeNull();
    expect(combined.metrics.longest_tx_sec).toBeNull();
    expect(combined.metrics.longest_query_sec).toBe(5);
    expect(combined.metrics.lock_waiters).toBe(2);
    expect(combined.counters.commits).toBe(10);
    expect(combined.capabilities.slowQueriesUsable).toBe(false);
    expect(combined.limitations).toEqual(
      expect.arrayContaining([
        LIMITATION_CODES.performanceSchemaDisabled,
        LIMITATION_CODES.sessionTxDetailsUnavailable,
        LIMITATION_CODES.deadlocksCounterUnavailable,
      ]),
    );
  });

  it("detects restricted processlist in the degraded path with a one-thread tolerance", () => {
    const show = parseMySqlShowStatus(
      makeResult(showColumns, [
        ...showRows.filter(([name]) => name !== "Threads_connected"),
        ["Threads_connected", "6"],
      ]),
    );
    const restrictedSession = parseMySqlSessionSnapshot(
      makeResult(sessionColumns, [
        ["8.0.39", "0", "150", "3", "2", "1", "5"],
      ]),
      "mysql",
    );
    const restricted = combineMySqlDegradedCore(show, restrictedSession);
    expect(restricted.limitations).toContain(
      LIMITATION_CODES.processPrivilegeMissing,
    );
    expect(restricted.metrics.sessions_active).toBeNull();
    expect(restricted.metrics.sessions_idle).toBeNull();
    expect(restricted.metrics.longest_query_sec).toBeNull();
    expect(restricted.metrics.connections_used).toBe(5);

    // expected others = 6 - 1 = 5; visible 4 differs by 1 and is allowed.
    const toleratedSession = parseMySqlSessionSnapshot(
      makeResult(sessionColumns, [
        ["8.0.39", "0", "150", "4", "2", "1", "5"],
      ]),
      "mysql",
    );
    const tolerated = combineMySqlDegradedCore(show, toleratedSession);
    expect(tolerated.limitations).not.toContain(
      LIMITATION_CODES.processPrivilegeMissing,
    );
    expect(tolerated.metrics.sessions_active).toBe(1);
    expect(tolerated.metrics.sessions_idle).toBe(2);
    expect(tolerated.metrics.longest_query_sec).toBe(5);
  });

  it("parses session snapshots that include transaction columns", () => {
    const session = parseMySqlSessionSnapshot(
      makeResult(
        [
          ...sessionColumns,
          "open_trx",
          "lock_wait_trx",
          "longest_trx_sec",
          "idle_in_trx",
        ],
        [["8.0.39", "1", "150", "3", "2", "1", "5", "2", "1", "40", "1"]],
      ),
      "mysql",
    );
    expect(session.metrics.sessions_idle_in_tx).toBe(1);
    expect(session.metrics.longest_tx_sec).toBe(40);
    expect(session.metrics.lock_waiters).toBe(1);
    expect(session.limitations).not.toContain(
      LIMITATION_CODES.sessionTxDetailsUnavailable,
    );
  });
});

describe("parseMySqlSlowQueries", () => {
  const columns = [
    "schema_name",
    "digest",
    "digest_text",
    "exec_count",
    "total_latency_sec",
    "avg_latency_sec",
    "max_latency_sec",
    "rows_examined",
    "rows_sent",
    "no_index_used",
    "tmp_disk_tables",
    "errors",
    "FIRST_SEEN",
    "LAST_SEEN",
  ];

  it("converts seconds to milliseconds and filters utility templates", () => {
    const parsed = parseMySqlSlowQueries(
      makeResult(columns, [
        [
          "shop",
          "digest-1",
          "SELECT * FROM orders WHERE id = ?",
          "12",
          "1.5",
          "0.125",
          "0.5",
          "100",
          "12",
          "0",
          "0",
          "0",
          "2026-01-01 00:00:00",
          "2026-01-01 01:00:00",
        ],
        [
          "shop",
          "digest-2",
          "CREATE USER 'x' IDENTIFIED BY 'secret'",
          "1",
          "0.1",
          "0.1",
          "0.1",
          "0",
          "0",
          "0",
          "0",
          "0",
          "2026-01-01 00:00:00",
          "2026-01-01 01:00:00",
        ],
        [
          null,
          "digest-3",
          "UPDATE orders SET total = ? WHERE id = ?",
          "4",
          "0.4",
          "0.1",
          "0.2",
          "20",
          "4",
          "0",
          "0",
          "0",
          "2026-01-01 00:00:00",
          "2026-01-01 01:00:00",
        ],
        [
          null,
          "digest-4",
          "SELECT /* hint */ * FROM products",
          "2",
          "0.2",
          "0.1",
          "0.1",
          "2",
          "2",
          "0",
          "0",
          "0",
          "2026-01-01 00:00:00",
          "2026-01-01 01:00:00",
        ],
      ]),
    );
    expect(parsed.filteredOut).toBe(1);
    expect(parsed.entries).toHaveLength(3);
    expect(parsed.entries[0]).toMatchObject({
      databaseName: "shop",
      schemaName: "shop",
      digest: "digest-1",
      template: "SELECT * FROM orders WHERE id = ?",
      calls: 12,
      totalTimeMs: 1500,
      meanTimeMs: 125,
      maxTimeMs: 500,
      rowsExamined: 100,
      rowsSent: 12,
    });
    expect(parsed.entries[1]).toMatchObject({
      databaseName: null,
      schemaName: null,
      template: "UPDATE orders SET total = ? WHERE id = ?",
    });
    expect(parsed.entries[2].template).toBe("SELECT * FROM products");
  });

  it("handles missing max_latency_sec column for MariaDB", () => {
    const mariaColumns = columns.filter(
      (column) => column !== "max_latency_sec",
    );
    const parsed = parseMySqlSlowQueries(
      makeResult(mariaColumns, [
        [
          "shop",
          "digest-1",
          "SELECT * FROM orders WHERE id = ?",
          "12",
          "1.5",
          "0.125",
          "100",
          "12",
          "0",
          "0",
          "0",
          "2026-01-01 00:00:00",
          "2026-01-01 01:00:00",
        ],
      ]),
    );
    expect(parsed.entries[0].maxTimeMs).toBeNull();
    expect(parsed.entries[0].totalTimeMs).toBe(1500);
  });
});

describe("parseMySqlCapacity", () => {
  const columns = [
    "kind",
    "schema_name",
    "table_name",
    "size_bytes",
    "data_bytes",
    "index_bytes",
    "free_bytes",
    "est_rows",
    "engine",
    "table_count",
  ];

  it("sums visible database sizes for the total size metric", () => {
    const parsed = parseMySqlCapacity(
      makeResult(columns, [
        ["database", "shop", null, "2000", null, null, "100", null, null, "5"],
        [
          "database",
          "analytics",
          null,
          "3000",
          null,
          null,
          "0",
          null,
          null,
          "2",
        ],
        [
          "table",
          "shop",
          "orders",
          "1500",
          "1000",
          "500",
          "50",
          "100",
          "InnoDB",
          null,
        ],
      ]),
    );
    expect(parsed.totalSizeBytes).toBe(5000);
    expect(parsed.metrics.total_size_bytes).toBe(5000);
    expect(parsed.databases).toHaveLength(2);
    expect(parsed.databases[0]).toMatchObject({
      name: "shop",
      sizeBytes: 2000,
      freeBytes: 100,
      tableCount: 5,
    });
    expect(parsed.tables[0]).toMatchObject({
      database: "shop",
      schema: "shop",
      table: "orders",
      totalBytes: 1500,
      dataBytes: 1000,
      indexBytes: 500,
      estimatedRows: 100,
      engine: "InnoDB",
    });
  });

  it("sums more than 50 schemas correctly", () => {
    const rows: unknown[][] = [];
    for (let index = 0; index < 60; index += 1) {
      rows.push([
        "database",
        `shop_${index}`,
        null,
        "1000",
        null,
        null,
        "0",
        null,
        null,
        "1",
      ]);
    }
    const parsed = parseMySqlCapacity(makeResult(columns, rows));
    expect(parsed.databases).toHaveLength(60);
    expect(parsed.totalSizeBytes).toBe(60000);
    expect(parsed.metrics.total_size_bytes).toBe(60000);
  });

  it("returns null total size when information_schema returns no schemas", () => {
    const parsed = parseMySqlCapacity(makeResult(columns, []));
    expect(parsed.totalSizeBytes).toBeNull();
    expect(parsed.metrics.total_size_bytes).toBeNull();
  });
});

describe("parseMySqlLockChains", () => {
  it("parses MySQL 8 lock chains without row data", () => {
    const parsed = parseMySqlLockChains(
      makeResult(
        [
          "waiting_trx_id",
          "waiting_thread",
          "wait_sec",
          "waiting_schema",
          "waiting_table",
          "blocking_trx_id",
          "blocking_thread",
          "blocking_trx_sec",
        ],
        [["trx-1", "11", "4", "shop", "orders", "trx-2", "12", "30"]],
      ),
    );
    expect(parsed.entries[0]).toMatchObject({
      waitingTrxId: "trx-1",
      waitingThread: 11,
      waitSec: 4,
      waitingSchema: "shop",
      waitingTable: "orders",
      blockingTrxId: "trx-2",
      blockingThread: 12,
      blockingTxSec: 30,
    });
  });

  it("parses the legacy lock mode column for 5.7 and MariaDB", () => {
    const parsed = parseMySqlLockChains(
      makeResult(
        [
          "waiting_trx_id",
          "waiting_thread",
          "wait_sec",
          "waiting_table",
          "waiting_lock_mode",
          "blocking_trx_id",
          "blocking_thread",
          "blocking_trx_sec",
        ],
        [["trx-1", "11", "2", "shop.orders", "X", "trx-2", "12", "10"]],
      ),
    );
    expect(parsed.entries[0].waitingLockMode).toBe("X");
    expect(parsed.entries[0].waitingSchema).toBeNull();
    expect(parsed.entries[0].waitingTable).toBe("shop.orders");
  });
});

describe("parseMySqlReplication", () => {
  it("parses SHOW REPLICA STATUS columns and keeps only error presence", () => {
    const parsed = parseMySqlReplication(
      makeResult(
        [
          "Channel_Name",
          "Replica_IO_Running",
          "Replica_SQL_Running",
          "Seconds_Behind_Source",
          "Last_IO_Error",
          "Last_SQL_Error",
        ],
        [["main", "Yes", "Yes", "3", "", ""]],
      ),
    );
    expect(parsed.configured).toBe(true);
    expect(parsed.state).toBe("replicating");
    expect(parsed.lagSec).toBe(3);
    expect(parsed.metrics.replication_lag_sec).toBe(3);
    expect(parsed.entries[0]).toMatchObject({
      channel: "main",
      ioRunning: true,
      sqlRunning: true,
      stopped: false,
      ioError: false,
      sqlError: false,
    });
  });

  it("marks the instance stopped when any replication channel is stopped", () => {
    const parsed = parseMySqlReplication(
      makeResult(
        [
          "Channel_Name",
          "Replica_IO_Running",
          "Replica_SQL_Running",
          "Seconds_Behind_Source",
          "Last_IO_Error",
          "Last_SQL_Error",
        ],
        [
          ["main", "Yes", "Yes", "1", "", ""],
          ["analytics", "No", "Yes", "5", "connection lost", ""],
        ],
      ),
    );
    expect(parsed.configured).toBe(true);
    expect(parsed.state).toBe("stopped");
    expect(parsed.entries).toHaveLength(2);
    expect(parsed.entries[1].stopped).toBe(true);
    expect(parsed.lagSec).toBe(5);
    expect(parsed.metrics.replication_lag_sec).toBe(5);
  });

  it("treats a stopped channel with null lag as stopped, not zero", () => {
    const parsed = parseMySqlReplication(
      makeResult(
        [
          "Channel_Name",
          "Replica_IO_Running",
          "Replica_SQL_Running",
          "Seconds_Behind_Source",
          "Last_IO_Error",
          "Last_SQL_Error",
        ],
        [["main", "No", "Yes", null, "auth failed for secret-user", ""]],
      ),
    );
    expect(parsed.state).toBe("stopped");
    expect(parsed.lagSec).toBeNull();
    expect(parsed.metrics.replication_lag_sec).toBeNull();
    expect(parsed.entries[0].stopped).toBe(true);
    expect(parsed.entries[0].ioError).toBe(true);
    expect(JSON.stringify(parsed)).not.toContain("auth failed");
  });

  it("parses legacy SHOW SLAVE STATUS column names", () => {
    const parsed = parseMySqlReplication(
      makeResult(
        [
          "Master_Host",
          "Slave_IO_Running",
          "Slave_SQL_Running",
          "Seconds_Behind_Master",
          "Last_IO_Error",
          "Last_SQL_Error",
        ],
        [
          [
            "db-primary.example",
            "Yes",
            "No",
            "12",
            "",
            "duplicate key error",
          ],
        ],
      ),
    );
    expect(parsed.configured).toBe(true);
    expect(parsed.state).toBe("stopped");
    expect(parsed.lagSec).toBe(12);
    expect(parsed.entries[0].channel).toBeNull();
    expect(parsed.entries[0].sqlError).toBe(true);
    expect(JSON.stringify(parsed)).not.toContain("duplicate key error");
    expect(JSON.stringify(parsed)).not.toContain("db-primary.example");
  });

  it("reports no replication when the status query returns no rows", () => {
    const parsed = parseMySqlReplication(
      makeResult(["Channel_Name", "Replica_IO_Running"], []),
    );
    expect(parsed.configured).toBe(false);
    expect(parsed.state).toBe("not_configured");
    expect(parsed.lagSec).toBeNull();
    expect(parsed.metrics.replication_lag_sec).toBeNull();
  });
});
