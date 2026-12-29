import type { AlertRule } from "../../../../service/src/contract";

export type AlertMetricGroup =
  | "status"
  | "connections"
  | "throughput"
  | "cache"
  | "locks"
  | "slowQueries"
  | "capacity";

/** Which of the seven overview answers should carry an alert marker. */
export function alertMetricGroup(rule: AlertRule): AlertMetricGroup {
  switch (rule) {
    case "unavailable":
    case "slow_response":
    case "replication_lag":
      return "status";
    case "connections_high":
    case "idle_in_transaction":
      return "connections";
    case "temp_disk_high":
      return "throughput";
    case "cache_hit_low":
      return "cache";
    case "long_transaction":
    case "lock_waiting":
    case "deadlocks":
      return "locks";
    case "dead_tuples_high":
      return "capacity";
    default:
      return "status";
  }
}
