import type { CapabilityLimitation, CapabilityLimitationCode, MetricKey } from "./contract";

const MESSAGES: Record<CapabilityLimitationCode, string> = {
  pg_stat_statements_missing: "pg_stat_statements is not installed in this database; slow query summaries are unavailable.",
  pg_stat_statements_not_preloaded: "pg_stat_statements is not preloaded by the server; slow query summaries are unavailable.",
  pg_session_details_restricted: "The account cannot see all session details; some session metrics are limited.",
  performance_schema_disabled: "performance_schema is disabled; slow query summaries and lock chains are unavailable.",
  performance_schema_unavailable: "performance_schema cannot be read with this account; some metrics are limited.",
  process_privilege_missing: "The account lacks the PROCESS privilege; session and transaction details are limited.",
  deadlocks_counter_unavailable: "The deadlock counter is unavailable on this server version.",
  slow_queries_unavailable: "Slow query summaries are unavailable for this connection.",
  replication_status_denied: "The account cannot read replication status.",
  session_tx_details_unavailable: "Session transaction details are unavailable for this account.",
  query_result_truncated: "A metrics query returned more rows than allowed; some details were truncated.",
  unsupported_engine: "This connection type is not supported for collection.",
  database_size_restricted: "Some databases were skipped because the account cannot read their size.",
  tps_explicit_transactions_only: "TPS only counts explicit commits and rollbacks on MySQL.",
  unknown: "A capability limitation was reported for this connection.",
};

const AFFECTED_METRICS: Partial<Record<CapabilityLimitationCode, MetricKey[]>> = {
  query_result_truncated: ["qps"],
  tps_explicit_transactions_only: ["tps"],
  database_size_restricted: ["total_size_bytes"],
};

export function limitationMessage(code: CapabilityLimitationCode): string {
  return MESSAGES[code] ?? MESSAGES.unknown;
}

export function toCapabilityLimitations(codes: readonly CapabilityLimitationCode[]): CapabilityLimitation[] {
  const seen = new Set<CapabilityLimitationCode>();
  const result: CapabilityLimitation[] = [];
  for (const code of codes) {
    if (seen.has(code)) continue;
    seen.add(code);
    result.push({
      code,
      message: limitationMessage(code),
      affectedMetrics: AFFECTED_METRICS[code] ?? [],
    });
  }
  return result;
}

export function mergeLimitationCodes(
  ...groups: ReadonlyArray<readonly CapabilityLimitationCode[] | undefined>
): CapabilityLimitationCode[] {
  const seen = new Set<CapabilityLimitationCode>();
  const result: CapabilityLimitationCode[] = [];
  for (const group of groups) {
    if (!group) continue;
    for (const code of group) {
      if (seen.has(code)) continue;
      seen.add(code);
      result.push(code);
    }
  }
  return result;
}
