import { describe, expect, it } from "vitest";
import type { DbxQueryOptions, DbxQueryResult } from "../src/contract";
import { MetricsCollector, type DbxQueryExecutor } from "../src/metrics-collector";
import { emptyCollectorCounters } from "../src/collector";

function result(columns: string[], rows: unknown[][], extra: Partial<DbxQueryResult> = {}): DbxQueryResult {
  return { columns, rows, execution_time_ms: 12, truncated: false, ...extra };
}

const pgCoreColumns = [
  "server_version_num", "version_text", "is_standby", "uptime_sec", "max_connections",
  "preload_libraries", "pg_stat_statements_schema", "client_backends", "hidden_sessions",
  "active", "idle", "idle_in_tx", "lock_waiters", "longest_tx_sec", "longest_query_sec",
  "longest_lock_wait_sec", "longest_idle_in_tx_sec", "numbackends", "xact_commit",
  "xact_rollback", "blks_read", "blks_hit", "temp_files", "temp_bytes", "deadlocks",
  "stats_reset", "database_count",
];

function pgCoreRow(overrides: Record<string, unknown> = {}): unknown[] {
  const defaults: Record<string, unknown> = {
    server_version_num: "160010", version_text: "PostgreSQL 16.10", is_standby: false,
    uptime_sec: "1000", max_connections: "100", preload_libraries: "pg_stat_statements",
    pg_stat_statements_schema: "monitor", client_backends: "5", hidden_sessions: "0",
    active: "2", idle: "2", idle_in_tx: "1", lock_waiters: "0", longest_tx_sec: "4",
    longest_query_sec: "1", longest_lock_wait_sec: "0", longest_idle_in_tx_sec: "0",
    numbackends: "5", xact_commit: "100", xact_rollback: "1", blks_read: "10",
    blks_hit: "990", temp_files: "0", temp_bytes: "0", deadlocks: "0",
    stats_reset: "|0", database_count: "3",
  };
  return pgCoreColumns.map((column) =>
    Object.prototype.hasOwnProperty.call(overrides, column) ? overrides[column] : defaults[column] ?? null,
  );
}

const myCoreColumns = [
  "version_text", "performance_schema_enabled", "max_connections", "uptime_sec",
  "threads_connected", "threads_running", "max_used_connections", "connections_total",
  "questions", "queries", "com_commit", "com_rollback", "deadlocks", "bp_read_requests",
  "bp_reads", "row_lock_current_waits", "created_tmp_tables", "created_tmp_disk_tables",
  "visible_other_threads", "idle_threads", "active_threads", "longest_query_sec",
  "longest_lock_wait_sec", "longest_idle_in_trx_sec", "open_trx", "lock_wait_trx",
  "longest_trx_sec", "idle_in_trx",
];

function myCoreRow(overrides: Record<string, unknown> = {}): unknown[] {
  const defaults: Record<string, unknown> = {
    version_text: "8.0.39", performance_schema_enabled: "1", max_connections: "200",
    uptime_sec: "1000", threads_connected: "6", threads_running: "2", max_used_connections: "9",
    connections_total: "50", questions: "500", queries: "800", com_commit: "20",
    com_rollback: "1", deadlocks: "0", bp_read_requests: "1000", bp_reads: "10",
    row_lock_current_waits: "0", created_tmp_tables: "5", created_tmp_disk_tables: "0",
    visible_other_threads: "5", idle_threads: "3", active_threads: "2", longest_query_sec: "2",
    longest_lock_wait_sec: "0", longest_idle_in_trx_sec: "0", open_trx: "1", lock_wait_trx: "0",
    longest_trx_sec: "5", idle_in_trx: "0",
  };
  return myCoreColumns.map((column) =>
    Object.prototype.hasOwnProperty.call(overrides, column) ? overrides[column] : defaults[column] ?? null,
  );
}

function showStatus(overrides: Record<string, string> = {}) {
  const values: Record<string, string> = {
    Uptime: "1000", Threads_connected: "6", Threads_running: "2", Max_used_connections: "9",
    Connections: "50", Questions: "500", Queries: "800", Com_commit: "20", Com_rollback: "1",
    Innodb_buffer_pool_read_requests: "1000", Innodb_buffer_pool_reads: "10",
    Innodb_row_lock_current_waits: "0", Innodb_deadlocks: "0", Created_tmp_tables: "5",
    Created_tmp_disk_tables: "0", ...overrides,
  };
  return result(["variable_name", "value"], Object.entries(values));
}

function sessionSnapshot(overrides: Record<string, unknown> = {}) {
  const defaults: Record<string, unknown> = {
    version_text: "10.11.6-MariaDB", performance_schema_enabled: "0", max_connections: "200",
    visible_other_threads: "5", idle_threads: "3", active_threads: "2", longest_query_sec: "2",
  };
  const columns = Object.keys(defaults);
  return result(columns, [columns.map((column) => (column in overrides ? overrides[column] : defaults[column]))]);
}

function executor(responses: Array<DbxQueryResult | Error>): DbxQueryExecutor & { calls: Array<{ sql: string; options?: DbxQueryOptions }> } {
  const calls: Array<{ sql: string; options?: DbxQueryOptions }> = [];
  const fn = (async (_connectionId: string, sql: string, options?: DbxQueryOptions) => {
    calls.push({ sql, options });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    if (!next) throw new Error("unexpected query");
    return next;
  }) as DbxQueryExecutor & { calls: typeof calls };
  fn.calls = calls;
  return fn;
}

const pgConnection = { id: "pg", engine: "postgres" as const, dbType: "postgres", database: null };
const myConnection = { id: "my", engine: "mysql" as const, dbType: "mysql", database: null };

function coreContext(now = 1_000_000, previous: { counters: ReturnType<typeof emptyCollectorCounters>; at: number; state?: any } | null = null) {
  return {
    now,
    intervalSec: 300,
    previousCounters: previous?.counters ?? null,
    previousAt: previous?.at ?? null,
    previousState: previous?.state ?? null,
  };
}

describe("MetricsCollector", () => {
  it("adds statement_calls only after PG detects a usable extension and falls back when it disappears", async () => {
    const query = executor([
      result(pgCoreColumns, [pgCoreRow()]),
      result([...pgCoreColumns, "statement_calls"], [pgCoreRow({ statement_calls: "900", blks_hit: "1970" })]),
      new Error("relation pg_stat_statements does not exist"),
      result(pgCoreColumns, [pgCoreRow({ pg_stat_statements_schema: null, preload_libraries: "" })]),
    ]);
    const collector = new MetricsCollector(query);
    const first = await collector.collectCore(pgConnection, coreContext());
    expect(query.calls[0]!.sql).not.toContain("statement_calls");
    expect(first.serverVersion).toBe("16.10");
    expect(first.longestLockWaitSec).toBe(0);
    expect(first.state?.pgStatStatementsUsable).toBe(true);

    const second = await collector.collectCore(
      pgConnection,
      coreContext(1_300_000, { counters: first.counters, at: 1_000_000, state: first.state! }),
    );
    expect(query.calls[1]!.sql).toContain("statement_calls");
    expect(second.metrics.qps).toBeNull();
    expect(second.cacheAccessesDelta).toBe(980);

    const fallback = await collector.collectCore(
      pgConnection,
      coreContext(1_600_000, { counters: second.counters, at: 1_300_000, state: second.state! }),
    );
    expect(query.calls[2]!.sql).toContain("statement_calls");
    expect(query.calls[3]!.sql).not.toContain("statement_calls");
    expect(fallback.state?.pgStatStatementsUsable).toBe(false);
    expect(fallback.limitations).toContain("pg_stat_statements_missing");
  });

  it("runs PG capacity as two queries with maxRows 1000 and chooses a table database", async () => {
    const query = executor([
      result(
        ["kind", "database_name", "size_bytes", "is_current", "skipped_databases"],
        [
          ["database", "app", "1000", false, null],
          ["database", "analytics", "2000", false, null],
          ["summary", null, "3000", null, "0"],
        ],
      ),
      result(
        ["kind", "database_name", "schema_name", "table_name", "total_bytes", "table_bytes", "index_bytes", "est_rows", "dead_rows", "dead_pct", "last_vacuum", "last_analyze"],
        [["table", "analytics", "public", "events", "900", "800", "100", "50", "2", "4.0", null, null]],
      ),
    ]);
    const collector = new MetricsCollector(query);
    const capacity = await collector.collectDatabaseCapacity(pgConnection, { now: 1_000 });
    expect(query.calls).toHaveLength(2);
    expect(query.calls[0]!.options?.maxRows).toBe(1_000);
    expect(query.calls[1]!.options?.maxRows).toBe(1_000);
    expect(query.calls[1]!.options?.database).toBe("analytics");
    expect(capacity.tablesDatabase).toBe("analytics");
    expect(capacity.totalSizeBytes).toBe(3_000);
    expect(capacity.tables?.[0]?.table).toBe("events");
  });

  it("falls back to MySQL degraded queries, remembers it for an hour and detects MariaDB", async () => {
    const query = executor([
      result(myCoreColumns, [myCoreRow({ version_text: "10.11.6-MariaDB", performance_schema_enabled: "0" })]),
      showStatus(),
      sessionSnapshot(),
      showStatus(),
      sessionSnapshot(),
    ]);
    const collector = new MetricsCollector(query);
    const first = await collector.collectCore(myConnection, coreContext(1_000_000));
    expect(query.calls).toHaveLength(3);
    expect(first.state?.engine).toBe("mariadb");
    expect(first.state?.mysqlDegraded).toBe(true);
    expect(first.cacheAccessesDelta).toBeNull();

    // Within the hour: no primary query, only the two degraded queries.
    const second = await collector.collectCore(
      myConnection,
      coreContext(1_300_000, { counters: first.counters, at: 1_000_000, state: first.state! }),
    );
    expect(query.calls).toHaveLength(5);
    expect(second.state?.engine).toBe("mariadb");
    expect(second.metrics.sessions_active).toBe(2);
  });

  it("retries the MySQL primary after an hour and recovers", async () => {
    const query = executor([
      result(myCoreColumns, [myCoreRow({ performance_schema_enabled: "0" })]),
      showStatus(),
      sessionSnapshot({ version_text: "8.0.39" }),
      result(myCoreColumns, [myCoreRow()]),
    ]);
    const collector = new MetricsCollector(query);
    const first = await collector.collectCore(myConnection, coreContext(1_000_000));
    expect(first.state?.mysqlDegraded).toBe(true);
    const second = await collector.collectCore(
      myConnection,
      coreContext(1_000_000 + 3_600_001, { counters: first.counters, at: 1_000_000, state: first.state! }),
    );
    expect(query.calls.at(-1)?.sql).not.toContain("SHOW GLOBAL STATUS");
    expect(second.state?.mysqlDegraded).toBe(false);
    expect(second.state?.engine).toBe("mysql");
  });

  it("returns ok:false with limitation codes instead of throwing for optional queries", async () => {
    const query = executor([
      result(pgCoreColumns, [pgCoreRow({ pg_stat_statements_schema: null, preload_libraries: "" })]),
      new Error("permission denied for relation pg_stat_statements"),
    ]);
    const collector = new MetricsCollector(query);
    const core = await collector.collectCore(pgConnection, coreContext());
    const slow = await collector.collectSlowQueries(pgConnection, { now: 1_000 });
    expect(slow.ok).toBe(true);
    expect(slow.entries).toEqual([]);
    const table = await collector.collectTableCapacity(pgConnection, "app", { now: 1_000 });
    expect(table.ok).toBe(false);
    expect(table.limitations.length).toBeGreaterThan(0);
    expect(core.state?.slowQueriesUsable).toBe(false);
  });

  it("keeps the truncation limitation when a capacity result is truncated", async () => {
    const query = executor([
      result(
        ["kind", "database_name", "size_bytes", "is_current", "skipped_databases"],
        [["summary", null, "3000", null, "0"]],
        { truncated: true },
      ),
    ]);
    const collector = new MetricsCollector(query);
    const capacity = await collector.collectDatabaseCapacity(pgConnection, { now: 1_000 });
    expect(capacity.limitations).toContain("query_result_truncated");
  });

  it("keeps an empty slow-query source when the extension is not usable before any query", async () => {
    const query = executor([result(pgCoreColumns, [pgCoreRow({ pg_stat_statements_schema: null, preload_libraries: "" })])]);
    const collector = new MetricsCollector(query);
    await collector.collectCore(pgConnection, coreContext());
    const slow = await collector.collectSlowQueries(pgConnection, { now: 1_000 });
    expect(slow.ok).toBe(true);
    expect(slow.entries).toEqual([]);
    expect(slow.limitations).toContain("pg_stat_statements_missing");
    // A known-missing capability costs no extra dbx_query call.
    expect(query.calls).toHaveLength(1);
  });

  it("rethrows MySQL connectivity and DBX policy errors without extra queries", async () => {
    class Denied extends Error {
      readonly code = "connection_denied";
    }
    class Unreachable extends Error {
      readonly code = "connection_failed";
    }
    for (const failure of [
      new Unreachable("connection refused"),
      new Denied("CONNECTION_OUT_OF_SCOPE"),
      new Error("Access denied for user 'fixture'@'localhost'"),
      new Error("dbx-mcp exited unexpectedly"),
    ]) {
      const query = executor([failure]);
      const collector = new MetricsCollector(query);
      await expect(collector.collectCore(myConnection, coreContext())).rejects.toBe(failure);
      expect(query.calls).toHaveLength(1);
    }
  });

  it("degrades MySQL only for permission or capability query errors", async () => {
    const query = executor([
      new Error("SELECT command denied to user 'fixture'@'localhost' for table 'global_status'"),
      showStatus(),
      sessionSnapshot({ version_text: "8.0.39" }),
    ]);
    const collector = new MetricsCollector(query);
    const core = await collector.collectCore(myConnection, coreContext(1_000_000));
    expect(query.calls).toHaveLength(3);
    expect(core.limitations.length).toBeGreaterThan(0);
    expect(core.state?.mysqlDegraded).toBe(true);
  });

  it("rethrows PostgreSQL transport errors but retries only when the extension query fails", async () => {
    const first = executor([result(pgCoreColumns, [pgCoreRow()])]);
    const collector = new MetricsCollector(first);
    const core = await collector.collectCore(pgConnection, coreContext());
    expect(core.state?.pgStatStatementsUsable).toBe(true);

    const transport = executor([new Error("connection refused")]);
    const transportCollector = new MetricsCollector(transport);
    (transportCollector as unknown as { states: Map<string, unknown> }).states.set(
      "pg",
      core.state,
    );
    await expect(
      transportCollector.collectCore(
        pgConnection,
        coreContext(1_300_000, { counters: core.counters, at: 1_000_000, state: core.state! }),
      ),
    ).rejects.toThrow(/connection refused/);
    expect(transport.calls).toHaveLength(1);

    const retry = executor([
      new Error('relation "monitor.pg_stat_statements" does not exist'),
      result(pgCoreColumns, [pgCoreRow({ pg_stat_statements_schema: null, preload_libraries: "" })]),
    ]);
    const retryCollector = new MetricsCollector(retry);
    const fallback = await retryCollector.collectCore(
      pgConnection,
      coreContext(1_300_000, { counters: core.counters, at: 1_000_000, state: core.state! }),
    );
    expect(retry.calls).toHaveLength(2);
    expect(retry.calls[0]!.sql).toContain("statement_calls");
    expect(retry.calls[1]!.sql).not.toContain("statement_calls");
    expect(fallback.limitations).toContain("pg_stat_statements_missing");
  });

  it("leaves MySQL transaction metrics null with a limitation when innodb_trx is not read", async () => {
    const query = executor([
      result(myCoreColumns, [myCoreRow({ performance_schema_enabled: "0" })]),
      showStatus(),
      sessionSnapshot({ version_text: "8.0.39" }),
    ]);
    const collector = new MetricsCollector(query);
    const core = await collector.collectCore(myConnection, coreContext(1_000_000));
    expect(core.metrics.sessions_idle_in_tx).toBeNull();
    expect(core.metrics.longest_tx_sec).toBeNull();
    expect(core.longestLockWaitSec).toBeNull();
    expect(core.longestIdleInTxSec).toBeNull();
    expect(core.limitations).toContain("session_tx_details_unavailable");
    expect(query.calls).toHaveLength(3);
  });

  it("reads PostgreSQL lock waits from pg_locks.waitstart only when the version is known to support it", async () => {
    const v16 = { major: 16, minor: 10, patch: 0, raw: "160010" };
    const v13 = { major: 13, minor: 0, patch: 0, raw: "130000" };

    const unknownVersion = executor([result(pgCoreColumns, [pgCoreRow({ longest_lock_wait_sec: null })])]);
    const unknownCollector = new MetricsCollector(unknownVersion);
    const firstRound = await unknownCollector.collectCore(pgConnection, coreContext());
    expect(unknownVersion.calls[0]!.sql).not.toContain("waitstart");
    expect(unknownVersion.calls[0]!.sql).toContain("NULL::bigint AS longest_lock_wait_sec");
    expect(firstRound.longestLockWaitSec).toBeNull();

    const pg16 = executor([result(pgCoreColumns, [pgCoreRow({ longest_lock_wait_sec: "1" })])]);
    const pg16Collector = new MetricsCollector(pg16);
    const state16 = { ...(firstRound.state ?? {}), version: v16, pgStatStatementsUsable: false };
    const round16 = await pg16Collector.collectCore(
      pgConnection,
      coreContext(1_300_000, { counters: firstRound.counters, at: 1_000_000, state: state16 }),
    );
    expect(pg16.calls[0]!.sql).toContain("pg_locks");
    expect(pg16.calls[0]!.sql).toContain("waitstart");
    expect(round16.longestLockWaitSec).toBe(1);

    const pg13 = executor([result(pgCoreColumns, [pgCoreRow({ longest_lock_wait_sec: null })])]);
    const pg13Collector = new MetricsCollector(pg13);
    const round13 = await pg13Collector.collectCore(
      pgConnection,
      coreContext(1_300_000, {
        counters: firstRound.counters,
        at: 1_000_000,
        state: { ...(firstRound.state ?? {}), version: v13, pgStatStatementsUsable: false },
      }),
    );
    expect(pg13.calls[0]!.sql).not.toContain("waitstart");
    expect(round13.longestLockWaitSec).toBeNull();
  });

  it("uses pg_locks.waitstart for the PostgreSQL blocking chain on 14+ and leaves the wait unknown below", async () => {
    const v16 = { major: 16, minor: 10, patch: 0, raw: "160010" };
    const columns = [
      "waiting_pid", "waiting_db", "waiting_user", "waiting_app", "waiting_state",
      "wait_event_type", "wait_event", "wait_sec", "waiting_tx_sec", "waiting_query_sec", "blocking_pids",
    ];

    const pg16 = executor([result(columns, [["40", "fixture_app", "fixture_user", "psql", "active", "Lock", "transactionid", "1", "2", "600", "41"]])]);
    const pg16Collector = new MetricsCollector(pg16);
    (pg16Collector as unknown as { states: Map<string, unknown> }).states.set("pg", { engine: "postgres", version: v16 });
    const blocking16 = await pg16Collector.collectBlocking(pgConnection, { now: 1_000 });
    expect(pg16.calls[0]!.sql).toContain("waitstart");
    expect(blocking16.entries[0]?.waitSec).toBe(1);

    const pg13 = executor([result(columns, [["40", "fixture_app", "fixture_user", "psql", "active", "Lock", "transactionid", null, "2", "600", "41"]])]);
    const pg13Collector = new MetricsCollector(pg13);
    (pg13Collector as unknown as { states: Map<string, unknown> }).states.set("pg", {
      engine: "postgres",
      version: { major: 13, minor: 0, patch: 0, raw: "130000" },
    });
    const blocking13 = await pg13Collector.collectBlocking(pgConnection, { now: 1_000 });
    expect(pg13.calls[0]!.sql).not.toContain("waitstart");
    expect(blocking13.entries[0]?.waitSec).toBeNull();
  });
});
