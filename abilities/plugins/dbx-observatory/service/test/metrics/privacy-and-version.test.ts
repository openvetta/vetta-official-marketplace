import { describe, expect, it } from "vitest";
import {
  LIMITATION_CODES,
  MAX_QUERY_TEMPLATE_LENGTH,
  METRIC_SEMANTICS,
  classifyMetricsQueryError,
  dueOptionalQueries,
  detectMySqlEngine,
  parsePostgresVersionNum,
  parseVersionText,
  sanitizeSlowQueryTemplate,
  stripSqlComments,
} from "../../src/metrics/index";

describe("query template privacy", () => {
  it("rejects utility statements that may keep literals verbatim", () => {
    const risky = [
      "CREATE USER admin IDENTIFIED BY 'secret-pass'",
      "ALTER ROLE admin PASSWORD 'secret-pass'",
      "COPY orders FROM '/private/dump.csv'",
      "SET application_name = 'tenant-42'",
      "SHOW VARIABLES LIKE 'secret'",
      "GRANT ALL ON *.* TO 'user'@'host'",
      "DROP TABLE orders",
      "DO $$ BEGIN PERFORM 1; END $$",
      "CALL refresh_stats('tenant')",
      "EXPLAIN SELECT * FROM orders",
      "PREPARE stmt FROM 'SELECT 1'",
    ];
    for (const sql of risky) {
      expect(sanitizeSlowQueryTemplate(sql)).toBeNull();
    }
  });

  it("keeps normalized DML templates with any case or leading whitespace", () => {
    const allowed = [
      "SELECT * FROM orders WHERE id = $1",
      "  insert into orders (id, total) values (?, ?)",
      "UPDATE orders SET total = ? WHERE id = ?",
      "DELETE FROM orders WHERE id = $1",
      "MERGE INTO orders USING staging ON (orders.id = staging.id) WHEN MATCHED THEN UPDATE SET total = staging.total",
      "WITH recent AS (SELECT * FROM orders) SELECT * FROM recent",
      "VALUES (1), (2)",
      "TABLE orders",
      "REPLACE INTO cache (k, v) VALUES (?, ?)",
    ];
    for (const sql of allowed) {
      expect(sanitizeSlowQueryTemplate(sql)).toBe(sql.trim());
    }
  });

  it("strips block, line and hash comments but keeps quoted literals", () => {
    expect(
      sanitizeSlowQueryTemplate(
        "SELECT /* tenant=42 */ * FROM orders -- trailing comment",
      ),
    ).toBe("SELECT * FROM orders");
    expect(
      sanitizeSlowQueryTemplate("SELECT # hidden\n * FROM orders", {
        engine: "mysql",
      }),
    ).toBe("SELECT * FROM orders");
    expect(
      sanitizeSlowQueryTemplate("SELECT # hidden\n * FROM orders", {
        engine: "mariadb",
      }),
    ).toBe("SELECT * FROM orders");
    expect(
      sanitizeSlowQueryTemplate("SELECT '--keep-me' AS marker FROM orders"),
    ).toBe("SELECT '--keep-me' AS marker FROM orders");
    expect(stripSqlComments("SELECT 1 /* a */ + 2")).toBe("SELECT 1 + 2");
  });

  it("keeps PostgreSQL # operators intact because # is not a comment there", () => {
    const withOperators =
      "SELECT payload #>> '{items,0}', payload #> '{meta}' FROM events WHERE id = $1";
    expect(sanitizeSlowQueryTemplate(withOperators, { engine: "postgres" })).toBe(
      withOperators,
    );
    expect(sanitizeSlowQueryTemplate(withOperators)).toBe(withOperators);
    expect(
      stripSqlComments("SELECT payload #- '{secret}' FROM events", {
        engine: "postgres",
      }),
    ).toBe("SELECT payload #- '{secret}' FROM events");
  });

  it("exports the MySQL explicit-transaction semantics code for the UI", () => {
    expect(METRIC_SEMANTICS.tpsExplicitTransactionsOnly).toBe(
      "tps_explicit_transactions_only",
    );
  });

  it("filters collector and DBX probe queries", () => {
    expect(
      sanitizeSlowQueryTemplate("SELECT count(*) FROM pg_stat_activity"),
    ).toBeNull();
    expect(
      sanitizeSlowQueryTemplate(
        "SELECT * FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Uptime'",
      ),
    ).toBeNull();
    expect(
      sanitizeSlowQueryTemplate(
        "SELECT * FROM information_schema.innodb_trx WHERE trx_state = 'LOCK WAIT'",
      ),
    ).toBeNull();
    expect(
      sanitizeSlowQueryTemplate("SELECT @@max_allowed_packet, @@wait_timeout"),
    ).toBeNull();
  });

  it("truncates templates to 300 characters", () => {
    const long = `SELECT ${"x".repeat(500)} FROM orders`;
    const sanitized = sanitizeSlowQueryTemplate(long);
    expect(sanitized).not.toBeNull();
    expect(Array.from(sanitized ?? "").length).toBe(MAX_QUERY_TEMPLATE_LENGTH);
    expect(sanitized?.startsWith("SELECT ")).toBe(true);
  });

  it("returns null for empty or non-string input", () => {
    expect(sanitizeSlowQueryTemplate("")).toBeNull();
    expect(sanitizeSlowQueryTemplate("   ")).toBeNull();
    expect(sanitizeSlowQueryTemplate(null)).toBeNull();
    expect(sanitizeSlowQueryTemplate(undefined)).toBeNull();
  });
});

describe("version parsing and engine branches", () => {
  it("parses PostgreSQL server_version_num for modern and legacy formats", () => {
    expect(parsePostgresVersionNum(160010)).toEqual({
      major: 16,
      minor: 10,
      patch: 0,
      raw: "160010",
    });
    expect(parsePostgresVersionNum(130000)).toEqual({
      major: 13,
      minor: 0,
      patch: 0,
      raw: "130000",
    });
    expect(parsePostgresVersionNum(90624)).toEqual({
      major: 9,
      minor: 6,
      patch: 24,
      raw: "90624",
    });
    expect(parsePostgresVersionNum(null)).toBeNull();
    expect(parsePostgresVersionNum(0)).toBeNull();
  });

  it("parses MySQL and MariaDB version strings including the legacy prefix", () => {
    expect(parseVersionText("8.0.39-0ubuntu0.22.04.1")).toMatchObject({
      major: 8,
      minor: 0,
      patch: 39,
    });
    expect(parseVersionText("5.5.5-10.11.6-MariaDB")).toMatchObject({
      major: 10,
      minor: 11,
      patch: 6,
    });
    expect(parseVersionText("10.5.0-MariaDB")).toMatchObject({
      major: 10,
      minor: 5,
      patch: 0,
    });
    expect(parseVersionText("not-a-version")).toBeNull();
    expect(parseVersionText(null)).toBeNull();
  });

  it("detects MariaDB from the version text", () => {
    expect(detectMySqlEngine("10.11.6-MariaDB", "mysql")).toBe("mariadb");
    expect(detectMySqlEngine("8.0.39", "mysql")).toBe("mysql");
    expect(detectMySqlEngine(null, "mariadb")).toBe("mariadb");
  });
});

describe("collection cadence", () => {
  const now = 1_000_000_000;
  it("runs locks only when waiters exist and schedules slow/capacity on cadence", () => {
    const fresh = dueOptionalQueries({
      now,
      lastSlowQueriesAt: null,
      lastCapacityAt: null,
      lastReplicationProbeAt: null,
      replicationActive: false,
      lockWaiters: 0,
    });
    expect(fresh).toEqual(["slow_queries", "capacity", "replication"]);

    const withWaiters = dueOptionalQueries({
      now,
      lastSlowQueriesAt: now - 14 * 60 * 1000,
      lastCapacityAt: now - 59 * 60 * 1000,
      lastReplicationProbeAt: now - 59 * 60 * 1000,
      replicationActive: false,
      lockWaiters: 2,
    });
    expect(withWaiters).toEqual(["locks"]);

    const dueAgain = dueOptionalQueries({
      now,
      lastSlowQueriesAt: now - 15 * 60 * 1000,
      lastCapacityAt: now - 60 * 60 * 1000,
      lastReplicationProbeAt: now - 60 * 60 * 1000,
      replicationActive: false,
      lockWaiters: null,
    });
    expect(dueAgain).toEqual(["slow_queries", "capacity", "replication"]);
  });

  it("queries replication every round once replication is active", () => {
    const due = dueOptionalQueries({
      now,
      lastSlowQueriesAt: now - 60 * 1000,
      lastCapacityAt: now - 60 * 1000,
      lastReplicationProbeAt: now - 60 * 1000,
      replicationActive: true,
      lockWaiters: 0,
    });
    expect(due).toEqual(["replication"]);
  });
});

describe("classifyMetricsQueryError", () => {
  it("maps missing extension, preload and permission errors to stable codes", () => {
    expect(
      classifyMetricsQueryError(
        'relation "pg_stat_statements" does not exist',
      ),
    ).toBe(LIMITATION_CODES.pgStatStatementsMissing);
    expect(
      classifyMetricsQueryError(
        "pg_stat_statements must be loaded via shared_preload_libraries",
      ),
    ).toBe(LIMITATION_CODES.pgStatStatementsNotPreloaded);
    expect(
      classifyMetricsQueryError(
        "ERROR 1142 (42000): SELECT command denied to user for table 'global_status'",
      ),
    ).toBe(LIMITATION_CODES.performanceSchemaUnavailable);
    expect(
      classifyMetricsQueryError(
        "Access denied; you need (at least one of) the PROCESS privilege(s) for this operation",
      ),
    ).toBe(LIMITATION_CODES.processPrivilegeMissing);
    expect(
      classifyMetricsQueryError(
        "ERROR 1227 (42000): Access denied; you need REPLICATION CLIENT privilege for this operation",
      ),
    ).toBe(LIMITATION_CODES.replicationStatusDenied);
    expect(
      classifyMetricsQueryError("query = <insufficient privilege>"),
    ).toBe(LIMITATION_CODES.pgSessionDetailsRestricted);
    expect(classifyMetricsQueryError("connection timed out")).toBeNull();
    expect(classifyMetricsQueryError(null)).toBeNull();
  });
});
