import { LIMITATION_CODES, type LimitationCode } from "./metric-types";

/**
 * Maps database error text to stable limitation codes so a missing capability
 * or permission degrades one card instead of failing the whole collection
 * round. Returns null when the error is not a recognized capability issue.
 */
export function classifyMetricsQueryError(
  message: string | null | undefined,
): LimitationCode | null {
  if (!message) {
    return null;
  }
  const text = message.toLowerCase();

  if (text.includes("pg_stat_statements")) {
    if (
      text.includes("shared_preload_libraries") ||
      text.includes("must be loaded")
    ) {
      return LIMITATION_CODES.pgStatStatementsNotPreloaded;
    }
    if (
      text.includes("does not exist") ||
      text.includes("undefined table") ||
      text.includes("no such table")
    ) {
      return LIMITATION_CODES.pgStatStatementsMissing;
    }
  }

  const mentionsPerformanceSchema =
    text.includes("performance_schema") ||
    text.includes("global_status") ||
    text.includes("events_statements_summary");
  if (mentionsPerformanceSchema) {
    if (
      text.includes("denied") ||
      text.includes("1142") ||
      text.includes("permission")
    ) {
      return LIMITATION_CODES.performanceSchemaUnavailable;
    }
    if (text.includes("disabled") || text.includes("unknown database")) {
      return LIMITATION_CODES.performanceSchemaDisabled;
    }
  }

  if (
    text.includes("process privilege") ||
    (text.includes("1227") && text.includes("process")) ||
    (text.includes("access denied") && text.includes("process"))
  ) {
    return LIMITATION_CODES.processPrivilegeMissing;
  }

  const mentionsReplication =
    text.includes("replica") || text.includes("slave");
  if (
    mentionsReplication &&
    (text.includes("denied") ||
      text.includes("1227") ||
      text.includes("replication client") ||
      text.includes("replica monitor"))
  ) {
    return LIMITATION_CODES.replicationStatusDenied;
  }

  if (text.includes("insufficient privilege")) {
    return LIMITATION_CODES.pgSessionDetailsRestricted;
  }

  return null;
}
