import { describe, expect, it } from "vitest";
import {
  ALERT_RULES,
  CAPABILITY_LIMITATION_CODES,
  DEFAULT_SETTINGS,
  METRIC_KEYS,
  ROUTE_LIST,
  connectionSettings,
  emptyMetricValues,
  normalizeEngine,
} from "../../service/src/contract";

describe("dbx-observatory contract", () => {
  it("keeps the fixed MetricKey list", () => {
    expect(METRIC_KEYS).toEqual([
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
    ]);
    expect(Object.keys(emptyMetricValues())).toHaveLength(METRIC_KEYS.length);
    expect(Object.values(emptyMetricValues()).every((value) => value === null)).toBe(true);
  });

  it("normalizes only the supported engines", () => {
    expect(normalizeEngine("postgres")).toBe("postgres");
    expect(normalizeEngine("PostgreSQL")).toBe("postgres");
    expect(normalizeEngine("mysql")).toBe("mysql");
    expect(normalizeEngine("mariadb")).toBe("mariadb");
    expect(normalizeEngine("redis")).toBeNull();
    expect(normalizeEngine("sqlite")).toBeNull();
  });

  it("defaults every connection to disabled and development", () => {
    expect(connectionSettings(DEFAULT_SETTINGS, "unknown-connection")).toEqual({
      enabled: false,
      environment: "development",
    });
    expect(connectionSettings(DEFAULT_SETTINGS, "unknown-connection").enabled).toBe(false);
  });

  it("keeps the fixed alert rule union", () => {
    expect(ALERT_RULES).toEqual([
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
    ]);
  });

  it("keeps the shared capability limitation code list", () => {
    expect(CAPABILITY_LIMITATION_CODES).toEqual([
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
    ]);
  });

  it("marks every declared route as implemented", () => {
    expect(ROUTE_LIST.every((route) => route.implemented)).toBe(true);
    expect(ROUTE_LIST.map((route) => route.name)).toEqual([
      "health",
      "connections",
      "overview",
      "series",
      "slowQueries",
      "capacity",
      "blocking",
      "alerts",
      "settingsGet",
      "settingsPut",
      "sampleNow",
    ]);
  });
});
