import { describe, expect, it } from "vitest";
import {
  LIMITATION_CODES,
  buildPostgresCoreQuery,
  buildPostgresDatabaseCapacityQuery,
  buildPostgresLockChainQuery,
  buildPostgresReplicationQuery,
  buildPostgresSlowQueriesQuery,
  buildPostgresTableCapacityQuery,
  choosePostgresTableDatabase,
  parsePostgresCore,
  parsePostgresDatabaseCapacity,
  parsePostgresLockChains,
  parsePostgresReplication,
  parsePostgresSlowQueries,
  parsePostgresTableCapacity,
  quotePgIdent,
  supportsPgLockWaitStart,
  type DbxQueryResult,
} from "../../src/metrics/index";

function makeResult(
  columns: string[],
  rows: unknown[][],
  extra: Partial<DbxQueryResult> = {},
): DbxQueryResult {
  return {
    columns,
    rows,
    execution_time_ms: 12,
    truncated: false,
    ...extra,
  };
}

const coreColumns = [
  "server_version_num",
  "version_text",
  "is_standby",
  "uptime_sec",
  "max_connections",
  "preload_libraries",
  "pg_stat_statements_schema",
  "client_backends",
  "hidden_sessions",
  "active",
  "idle",
  "idle_in_tx",
  "lock_waiters",
  "longest_tx_sec",
  "longest_query_sec",
  "numbackends",
  "xact_commit",
  "xact_rollback",
  "blks_read",
  "blks_hit",
  "temp_files",
  "temp_bytes",
  "deadlocks",
  "stats_reset",
  "database_count",
  "statement_calls",
];

function coreRow(overrides: Record<string, unknown> = {}): unknown[] {
  const defaults: Record<string, unknown> = {
    server_version_num: "160010",
    version_text: "PostgreSQL 16.4 (fixture build)",
    is_standby: false,
    uptime_sec: "86400",
    max_connections: "100",
    preload_libraries: "pg_stat_statements, auto_explain",
    pg_stat_statements_schema: "monitor",
    client_backends: "8",
    hidden_sessions: "0",
    active: "2",
    idle: "4",
    idle_in_tx: "1",
    lock_waiters: "0",
    longest_tx_sec: "120",
    longest_query_sec: "45",
    numbackends: "8",
    xact_commit: "1000",
    xact_rollback: "20",
    blks_read: "300",
    blks_hit: "9700",
    temp_files: "2",
    temp_bytes: "4096",
    deadlocks: "1",
    stats_reset: "|0",
    database_count: "4",
    statement_calls: "5000",
  };
  return coreColumns.map((column) =>
    Object.prototype.hasOwnProperty.call(overrides, column)
      ? overrides[column]
      : defaults[column],
  );
}

describe("PostgreSQL query builders", () => {
  it("builds a single core query that aggregates all databases and excludes the collector session", () => {
    const sql = buildPostgresCoreQuery();
    expect(sql).toContain("pid <> pg_backend_pid()");
    expect(sql).toContain("pg_stat_activity");
    expect(sql).toContain("pg_stat_database");
    expect(sql).toContain("SUM(numbackends) AS numbackends");
    expect(sql).toContain("SUM(xact_commit) AS xact_commit");
    expect(sql).toContain("SUM(blks_hit) AS blks_hit");
    expect(sql).toContain("WHERE datname IS NOT NULL");
    expect(sql).not.toContain("WHERE datname = current_database()");
    expect(sql).toContain("pg_extension");
    expect(sql).toContain("shared_preload_libraries");
    expect(sql).toContain("<insufficient privilege>");
    expect(sql).not.toContain("statement_calls");
    expect(sql).not.toMatch(/\bAS\s+query\b/i);
  });

  it("adds an instance-wide statement_calls subquery when available", () => {
    const sql = buildPostgresCoreQuery({
      pgStatStatementsSchema: 'odd"schema',
    });
    expect(sql).toContain('"odd""schema".pg_stat_statements) AS statement_calls');
    expect(sql).not.toContain("WHERE dbid =");
    expect(quotePgIdent('odd"schema')).toBe('"odd""schema"');
  });

  it("selects slow query time columns by PostgreSQL version and joins database names", () => {
    const v13 = buildPostgresSlowQueriesQuery({
      schema: "monitor",
      version: { major: 13, minor: 0, patch: 0, raw: "13" },
    });
    expect(v13).toContain(
      "s.total_exec_time, s.mean_exec_time, s.max_exec_time",
    );
    expect(v13).toContain('FROM "monitor".pg_stat_statements s');
    expect(v13).toContain("LEFT JOIN pg_database d ON d.oid = s.dbid");
    expect(v13).toContain("d.datname AS database_name");
    expect(v13).not.toContain("WHERE dbid = (SELECT oid");
    expect(v13).toContain("left(s.query, 300) AS query_text");
    expect(v13).not.toContain("QUERY_SAMPLE_TEXT");

    const v12 = buildPostgresSlowQueriesQuery({
      schema: "public",
      version: { major: 12, minor: 4, patch: 0, raw: "12" },
    });
    expect(v12).toContain("s.total_time AS total_exec_time");
    expect(v12).toContain("s.mean_time AS mean_exec_time");
    expect(v12).toContain("s.max_time AS max_exec_time");
  });

  it("builds split database and table capacity queries", () => {
    const databaseSql = buildPostgresDatabaseCapacityQuery();
    expect(databaseSql).toContain("has_database_privilege(oid, 'CONNECT')");
    expect(databaseSql).toContain("pg_read_all_stats");
    expect(databaseSql).toContain("pg_database_size(datname)");
    expect(databaseSql).toContain("skipped_databases");
    expect(databaseSql).not.toContain("LIMIT 50");
    expect(databaseSql).toContain("'summary'");

    const tableSql = buildPostgresTableCapacityQuery();
    expect(tableSql).toContain("current_database() AS database_name");
    expect(tableSql).toContain("pg_stat_user_tables");
    expect(tableSql).toContain("LIMIT 30");
    expect(tableSql).toContain("LIMIT 20");
    expect(tableSql).toContain("ORDER BY total_bytes DESC");
  });

  it("builds lock chain and replication queries", () => {
    const locks = buildPostgresLockChainQuery();
    expect(locks).toContain("pg_blocking_pids");
    expect(locks).toContain("wait_event_type = 'Lock'");
    expect(locks).not.toMatch(/w\.query(?![_a-z])/i);
    // Unknown version: never reference pg_locks.waitstart.
    expect(locks).not.toContain("waitstart");
    expect(locks).toContain("NULL::bigint AS wait_sec");

    const locks14 = buildPostgresLockChainQuery({ lockWaitStart: true });
    expect(locks14).toContain("FROM pg_locks l");
    expect(locks14).toContain("l.waitstart");
    expect(locks14).toContain("NOT l.granted");
    expect(locks14).not.toContain("NULL::bigint AS wait_sec");

    const primary = buildPostgresReplicationQuery(false);
    expect(primary).toContain("pg_stat_replication");
    expect(primary).toContain("pg_current_wal_lsn()");

    const standby = buildPostgresReplicationQuery(true);
    expect(standby).toContain("pg_last_wal_replay_lsn()");
    expect(standby).toContain("WHERE pg_is_in_recovery()");
  });

  it("gates pg_locks.waitstart on PostgreSQL 14 and never on an unknown version", () => {
    const v14 = { major: 14, minor: 0, patch: 0, raw: "140000" };
    const v13 = { major: 13, minor: 0, patch: 0, raw: "130000" };
    expect(supportsPgLockWaitStart(v14)).toBe(true);
    expect(supportsPgLockWaitStart(v13)).toBe(false);
    expect(supportsPgLockWaitStart(null)).toBe(false);

    const unknown = buildPostgresCoreQuery();
    expect(unknown).not.toContain("waitstart");
    expect(unknown).toContain("NULL::bigint AS longest_lock_wait_sec");

    const pg14 = buildPostgresCoreQuery({ lockWaitStart: true });
    expect(pg14).toContain("waiters AS");
    expect(pg14).toContain("l.waitstart");
    expect(pg14).toContain("CROSS JOIN waiters");
    // Lock wait is measured from pg_locks, never from state_change.
    expect(pg14).not.toContain("state_change)) FILTER (WHERE backend_type = 'client backend' AND wait_event_type = 'Lock'");
    // A missing closing parenthesis in a CTE once reached a real database in review.
    expect(pg14).toMatch(/, waiters AS \([\s\S]*\n\)\nSELECT/u);
  });

  it("keeps every generated PostgreSQL statement structurally balanced", () => {
    const statements = [
      buildPostgresCoreQuery(),
      buildPostgresCoreQuery({ lockWaitStart: true }),
      buildPostgresCoreQuery({ pgStatStatementsSchema: "monitor", lockWaitStart: true }),
      buildPostgresLockChainQuery(),
      buildPostgresLockChainQuery({ lockWaitStart: true }),
      buildPostgresSlowQueriesQuery({
        schema: "monitor",
        version: { major: 16, minor: 0, patch: 0, raw: "16" },
      }),
      buildPostgresDatabaseCapacityQuery(),
      buildPostgresTableCapacityQuery(),
    ];
    for (const sql of statements) {
      const open = sql.split("(").length - 1;
      const close = sql.split(")").length - 1;
      expect(close).toBe(open);
      expect(sql.trim().endsWith(";")).toBe(false);
      expect(sql).not.toContain("\n\n\n");
    }
  });
});

describe("choosePostgresTableDatabase", () => {
  it("prefers the configured database", () => {
    expect(
      choosePostgresTableDatabase({
        configuredDatabase: "configured_db",
        databases: [{ name: "largest_db", sizeBytes: 9000 }],
      }),
    ).toBe("configured_db");
  });

  it("picks the largest non-template database when not configured", () => {
    expect(
      choosePostgresTableDatabase({
        configuredDatabase: null,
        databases: [
          { name: "small_db", sizeBytes: 100 },
          { name: "template_x", sizeBytes: 9999, isTemplate: true },
          { name: "large_db", sizeBytes: 5000 },
        ],
      }),
    ).toBe("large_db");
  });

  it("breaks size ties by name and returns null when there is no candidate", () => {
    expect(
      choosePostgresTableDatabase({
        databases: [
          { name: "zeta_db", sizeBytes: 100 },
          { name: "alpha_db", sizeBytes: 100 },
        ],
      }),
    ).toBe("alpha_db");
    expect(choosePostgresTableDatabase({ databases: [] })).toBeNull();
    expect(
      choosePostgresTableDatabase({
        configuredDatabase: "  ",
        databases: [{ name: "tpl", sizeBytes: 10, isTemplate: true }],
      }),
    ).toBeNull();
  });
});

describe("parsePostgresCore", () => {
  it("parses string-encoded numbers and detects a usable extension in a custom schema", () => {
    const parsed = parsePostgresCore(makeResult(coreColumns, [coreRow()]));
    expect(parsed.metrics.response_ms).toBe(12);
    expect(parsed.metrics.uptime_sec).toBe(86400);
    expect(parsed.metrics.connections_used).toBe(7);
    expect(parsed.metrics.connections_max).toBe(100);
    expect(parsed.metrics.sessions_active).toBe(2);
    expect(parsed.metrics.sessions_idle).toBe(4);
    expect(parsed.metrics.sessions_idle_in_tx).toBe(1);
    expect(parsed.metrics.longest_tx_sec).toBe(120);
    expect(parsed.metrics.longest_query_sec).toBe(45);
    expect(parsed.metrics.lock_waiters).toBe(0);

    expect(parsed.counters.commits).toBe(1000);
    expect(parsed.counters.rollbacks).toBe(20);
    expect(parsed.counters.queryCalls).toBe(5000);
    expect(parsed.counters.cacheHits).toBe(9700);
    expect(parsed.counters.cacheMisses).toBe(300);
    expect(parsed.counters.tempFiles).toBe(2);
    expect(parsed.counters.tempBytes).toBe(4096);
    expect(parsed.counters.deadlocks).toBe(1);
    expect(parsed.counters.statsReset).toBe("|0");

    expect(parsed.capabilities.engine).toBe("postgres");
    expect(parsed.capabilities.version).toMatchObject({
      major: 16,
      minor: 10,
    });
    expect(parsed.capabilities.pgStatStatements).toEqual({
      scope: "connected_database",
      installed: true,
      schema: "monitor",
      preloaded: true,
      usable: true,
    });
    expect(parsed.capabilities.slowQueriesUsable).toBe(true);
    expect(parsed.limitations).toEqual([]);
    expect(parsed.selfExcluded).toBe(true);
  });

  it("reports a missing extension without failing the round", () => {
    const parsed = parsePostgresCore(
      makeResult(coreColumns, [
        coreRow({
          preload_libraries: "",
          pg_stat_statements_schema: null,
          statement_calls: null,
        }),
      ]),
    );
    expect(parsed.capabilities.pgStatStatements).toMatchObject({
      scope: "connected_database",
      installed: false,
      usable: false,
    });
    expect(parsed.capabilities.slowQueriesUsable).toBe(false);
    expect(parsed.limitations).toContain(
      LIMITATION_CODES.pgStatStatementsMissing,
    );
    expect(parsed.metrics.connections_used).toBe(7);
  });

  it("distinguishes installed-but-not-preloaded from missing", () => {
    const parsed = parsePostgresCore(
      makeResult(coreColumns, [
        coreRow({ preload_libraries: "auto_explain", statement_calls: null }),
      ]),
    );
    expect(parsed.capabilities.pgStatStatements).toMatchObject({
      scope: "connected_database",
      installed: true,
      schema: "monitor",
      preloaded: false,
      usable: false,
    });
    expect(parsed.limitations).toContain(
      LIMITATION_CODES.pgStatStatementsNotPreloaded,
    );
    expect(parsed.limitations).not.toContain(
      LIMITATION_CODES.pgStatStatementsMissing,
    );
  });

  it("degrades session details and connection count when privileges are hidden", () => {
    const parsed = parsePostgresCore(
      makeResult(coreColumns, [
        coreRow({
          hidden_sessions: "2",
          numbackends: "6",
          client_backends: "1",
          active: "0",
          idle: "0",
          idle_in_tx: "0",
          lock_waiters: "0",
          longest_tx_sec: "0",
          longest_query_sec: "0",
        }),
      ]),
    );
    expect(parsed.limitations).toContain(
      LIMITATION_CODES.pgSessionDetailsRestricted,
    );
    expect(parsed.metrics.connections_used).toBe(5);
    expect(parsed.metrics.sessions_active).toBeNull();
    expect(parsed.metrics.sessions_idle).toBeNull();
    expect(parsed.metrics.sessions_idle_in_tx).toBeNull();
    expect(parsed.metrics.longest_tx_sec).toBeNull();
    expect(parsed.metrics.longest_query_sec).toBeNull();
    expect(parsed.metrics.lock_waiters).toBeNull();
  });

  it("marks truncated results and tolerates an empty result", () => {
    const truncated = parsePostgresCore(
      makeResult(coreColumns, [coreRow()], { truncated: true }),
    );
    expect(truncated.truncated).toBe(true);
    expect(truncated.limitations).toContain(LIMITATION_CODES.resultTruncated);

    const empty = parsePostgresCore(makeResult(coreColumns, []));
    expect(empty.metrics.connections_used).toBeNull();
    expect(empty.capabilities.slowQueriesUsable).toBe(false);
    expect(empty.metrics.response_ms).toBe(12);
  });
});

describe("parsePostgresSlowQueries", () => {
  const columns = [
    "queryid",
    "database_name",
    "calls",
    "total_exec_time",
    "mean_exec_time",
    "max_exec_time",
    "rows",
    "shared_blks_hit",
    "shared_blks_read",
    "temp_blks_written",
    "query_text",
  ];

  it("keeps normalized DML across databases, strips comments and drops risky statements", () => {
    const longSelect = `SELECT ${"c".repeat(400)} FROM orders`;
    const parsed = parsePostgresSlowQueries(
      makeResult(columns, [
        [
          "101",
          "app_main",
          "10",
          "250.5",
          "25.05",
          "100",
          "50",
          "900",
          "10",
          "2",
          "SELECT * FROM orders WHERE id = $1",
        ],
        [
          "102",
          "app_archive",
          "3",
          "1",
          "0.3",
          "1",
          "1",
          "0",
          "0",
          "0",
          "COPY orders FROM '/private/dump.csv'",
        ],
        [
          "103",
          "app_main",
          "1",
          "0.5",
          "0.5",
          "0.5",
          "0",
          "0",
          "0",
          "0",
          "SELECT /* secret=123 */ * FROM customers -- tail",
        ],
        [
          "104",
          "app_main",
          "2",
          "2",
          "1",
          "1",
          "0",
          "0",
          "0",
          "0",
          "SELECT count(*) FROM pg_stat_activity",
        ],
        [
          "105",
          "app_analytics",
          "1",
          "3",
          "3",
          "3",
          "0",
          "0",
          "0",
          "0",
          longSelect,
        ],
      ]),
    );
    expect(parsed.filteredOut).toBe(2);
    expect(parsed.entries).toHaveLength(3);

    const first = parsed.entries[0];
    expect(first.queryId).toBe("101");
    expect(first.databaseName).toBe("app_main");
    expect(first.template).toBe("SELECT * FROM orders WHERE id = $1");
    expect(first.calls).toBe(10);
    expect(first.totalTimeMs).toBe(250.5);
    expect(first.meanTimeMs).toBe(25.05);
    expect(first.maxTimeMs).toBe(100);
    expect(first.rows).toBe(50);
    expect(first.blocksHit).toBe(900);
    expect(first.blocksRead).toBe(10);
    expect(first.tempBlocksWritten).toBe(2);

    expect(parsed.entries[1].template).toBe("SELECT * FROM customers");
    expect(parsed.entries[1].databaseName).toBe("app_main");
    expect(parsed.entries[2].databaseName).toBe("app_analytics");
    expect(Array.from(parsed.entries[2].template).length).toBe(300);
  });

  it("keeps PostgreSQL # operators intact in templates", () => {
    const parsed = parsePostgresSlowQueries(
      makeResult(columns, [
        [
          "201",
          "app_main",
          "1",
          "1",
          "1",
          "1",
          "0",
          "0",
          "0",
          "0",
          "SELECT payload #>> '{items,0}' FROM events WHERE id = $1",
        ],
      ]),
    );
    expect(parsed.entries[0].template).toBe(
      "SELECT payload #>> '{items,0}' FROM events WHERE id = $1",
    );
  });
});

describe("PostgreSQL split capacity parsers", () => {
  const databaseColumns = [
    "kind",
    "database_name",
    "size_bytes",
    "is_current",
    "skipped_databases",
  ];

  it("sums all accessible databases from the summary row and flags skipped databases", () => {
    const parsed = parsePostgresDatabaseCapacity(
      makeResult(databaseColumns, [
        ["database", "app_main", "5000000", true, null],
        ["database", "app_archive", "1000000", false, null],
        ["summary", null, "6000000", null, "2"],
      ]),
    );
    expect(parsed.totalSizeBytes).toBe(6000000);
    expect(parsed.metrics.total_size_bytes).toBe(6000000);
    expect(parsed.databases).toHaveLength(2);
    expect(parsed.databases[0]).toMatchObject({
      name: "app_main",
      sizeBytes: 5000000,
      isCurrent: true,
    });
    expect(parsed.skippedDatabases).toBe(2);
    expect(parsed.limitations).toContain(
      LIMITATION_CODES.databaseSizeRestricted,
    );
  });

  it("sums more than 50 databases correctly with or without a summary row", () => {
    const rows: unknown[][] = [];
    for (let index = 0; index < 60; index += 1) {
      rows.push(["database", `db_${index}`, "1000", index === 0, null]);
    }
    const withoutSummary = parsePostgresDatabaseCapacity(
      makeResult(databaseColumns, rows),
    );
    expect(withoutSummary.databases).toHaveLength(60);
    expect(withoutSummary.totalSizeBytes).toBe(60000);

    const withSummary = parsePostgresDatabaseCapacity(
      makeResult(databaseColumns, [
        ...rows,
        ["summary", null, "60000", null, "0"],
      ]),
    );
    expect(withSummary.totalSizeBytes).toBe(60000);
    expect(withSummary.limitations).toEqual([]);
  });

  it("returns null total size when no database rows exist", () => {
    const parsed = parsePostgresDatabaseCapacity(
      makeResult(databaseColumns, []),
    );
    expect(parsed.totalSizeBytes).toBeNull();
    expect(parsed.metrics.total_size_bytes).toBeNull();
  });

  it("parses table capacity with database name", () => {
    const parsed = parsePostgresTableCapacity(
      makeResult(
        [
          "kind",
          "database_name",
          "schema_name",
          "table_name",
          "total_bytes",
          "table_bytes",
          "index_bytes",
          "est_rows",
          "dead_rows",
          "dead_pct",
          "last_vacuum",
          "last_analyze",
        ],
        [
          [
            "table",
            "app_main",
            "public",
            "orders",
            "3000000",
            "2000000",
            "1000000",
            "1000",
            "50",
            "4.8",
            "2026-01-01T00:00:00Z",
            null,
          ],
        ],
      ),
    );
    expect(parsed.tables).toHaveLength(1);
    expect(parsed.tables[0]).toMatchObject({
      database: "app_main",
      schema: "public",
      table: "orders",
      totalBytes: 3000000,
      dataBytes: 2000000,
      indexBytes: 1000000,
      estimatedRows: 1000,
      deadRows: 50,
    });
    expect(parsed.tables[0].deadRatio).toBeCloseTo(0.048);
    expect(parsed.tables[0].lastVacuum).toBe("2026-01-01T00:00:00Z");
  });

  it("returns an empty table list for an empty result", () => {
    expect(parsePostgresTableCapacity(makeResult([], [])).tables).toEqual([]);
  });
});

describe("parsePostgresLockChains", () => {
  it("parses blocking pid lists and the pg_locks wait duration", () => {
    const parsed = parsePostgresLockChains(
      makeResult(
        [
          "waiting_pid",
          "waiting_db",
          "waiting_user",
          "waiting_app",
          "waiting_state",
          "wait_event_type",
          "wait_event",
          "wait_sec",
          "waiting_tx_sec",
          "waiting_query_sec",
          "blocking_pids",
        ],
        [
          [
            "42",
            "app_main",
            "reporter",
            "worker-1",
            "active",
            "Lock",
            "relation",
            "1",
            "30",
            "600",
            "7,9",
          ],
        ],
      ),
    );
    expect(parsed.entries).toHaveLength(1);
    expect(parsed.entries[0]).toMatchObject({
      waitingPid: 42,
      waitingDatabase: "app_main",
      waitingUser: "reporter",
      waitingApplication: "worker-1",
      waitingState: "active",
      waitEventType: "Lock",
      waitEvent: "relation",
      waitingTxSec: 30,
      // Real wait duration, not the query duration (600s).
      waitSec: 1,
      blockingPids: [7, 9],
    });
  });

  it("leaves the wait duration null when pg_locks.waitstart is unavailable", () => {
    const parsed = parsePostgresLockChains(
      makeResult(
        ["waiting_pid", "wait_sec", "waiting_query_sec", "blocking_pids"],
        [["42", null, "600", "7"]],
      ),
    );
    expect(parsed.entries[0]?.waitSec).toBeNull();
  });

  it("returns an empty list when no one waits", () => {
    const parsed = parsePostgresLockChains(
      makeResult(["waiting_pid", "blocking_pids"], []),
    );
    expect(parsed.entries).toEqual([]);
  });
});

describe("parsePostgresReplication", () => {
  const primaryColumns = [
    "application_name",
    "client_addr",
    "state",
    "sync_state",
    "sent_lag_bytes",
    "replay_lag_bytes",
    "replay_lag_sec",
  ];

  it("parses primary replicas and takes the maximum replay lag", () => {
    const parsed = parsePostgresReplication(
      makeResult(primaryColumns, [
        [
          "replica_a",
          "198.51.100.10",
          "streaming",
          "async",
          "1000",
          "500",
          "1.5",
        ],
        [
          "replica_b",
          "198.51.100.11",
          "streaming",
          "sync",
          "2000",
          "1200",
          "3.2",
        ],
      ]),
      false,
    );
    expect(parsed.configured).toBe(true);
    expect(parsed.state).toBe("replicating");
    expect(parsed.lagSec).toBe(3.2);
    expect(parsed.metrics.replication_lag_sec).toBe(3.2);
    expect(parsed.entries).toHaveLength(2);
    expect(parsed.entries[0]).toMatchObject({
      applicationName: "replica_a",
      state: "streaming",
      syncState: "async",
      sentLagBytes: 1000,
      replayLagBytes: 500,
      lagSec: 1.5,
    });
  });

  it("reports not configured with a null lag when there are no replicas", () => {
    const parsed = parsePostgresReplication(
      makeResult(primaryColumns, []),
      false,
    );
    expect(parsed.configured).toBe(false);
    expect(parsed.state).toBe("not_configured");
    expect(parsed.lagSec).toBeNull();
    expect(parsed.metrics.replication_lag_sec).toBeNull();
  });

  it("parses standby replay status", () => {
    const parsed = parsePostgresReplication(
      makeResult(
        ["caught_up", "replay_lag_sec", "replay_paused"],
        [["true", "0", "false"]],
      ),
      true,
    );
    expect(parsed.isStandby).toBe(true);
    expect(parsed.state).toBe("standby");
    expect(parsed.configured).toBe(true);
    expect(parsed.lagSec).toBe(0);
    expect(parsed.metrics.replication_lag_sec).toBe(0);
    expect(parsed.entries[0]).toMatchObject({
      caughtUp: true,
      replayPaused: false,
      lagSec: 0,
    });
  });
});
