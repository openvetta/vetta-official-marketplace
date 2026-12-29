import type { AlertEntry, AlertRule } from "../../../service/src/contract";
import {
  formatInteger,
  formatMs,
  formatPercentValue,
  formatRatioPercent,
  formatSeconds,
} from "../formatters/metric-formatters";
import type { Translator } from "./translator";

function ratioOrPercent(value: number | null, locale: string): string {
  if (value === null) return "—";
  return Math.abs(value) <= 1 ? formatRatioPercent(value, locale) : formatPercentValue(value, locale);
}

function countOrRatio(value: number | null, locale: string): string {
  if (value === null) return "—";
  return Math.abs(value) <= 1 ? formatRatioPercent(value, locale) : formatInteger(value, locale);
}

function formatAlertValue(rule: AlertRule | "unknown", value: number | null, locale: string): string {
  switch (rule) {
    case "slow_response":
      return formatMs(value, locale);
    case "long_transaction":
    case "replication_lag":
      return formatSeconds(value, locale);
    case "connections_high":
      return ratioOrPercent(value, locale);
    case "cache_hit_low":
    case "temp_disk_high":
      return formatRatioPercent(value, locale);
    case "dead_tuples_high":
      return countOrRatio(value, locale);
    case "idle_in_transaction":
    case "lock_waiting":
    case "deadlocks":
      return formatInteger(value, locale);
    case "unavailable":
    default:
      return value === null ? "—" : formatInteger(value, locale);
  }
}

/** The service only reports rule + values; the UI composes the sentence per locale. */
export function alertCopy(
  alert: AlertEntry,
  t: Translator,
  locale: string,
): { title: string; detail: string } {
  const known = ["unavailable", "slow_response", "connections_high", "idle_in_transaction", "long_transaction", "lock_waiting", "deadlocks", "cache_hit_low", "temp_disk_high", "dead_tuples_high", "replication_lag"];
  const rule = known.includes(alert.rule) ? alert.rule : "unknown";
  return {
    title: t(`alert.rule.${rule}.title`),
    detail: t(`alert.rule.${rule}.detail`, {
      value: formatAlertValue(rule as AlertRule | "unknown", alert.value, locale),
      threshold: formatAlertValue(rule as AlertRule | "unknown", alert.threshold, locale),
    }),
  };
}
