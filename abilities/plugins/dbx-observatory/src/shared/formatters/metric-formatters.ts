import type { MetricKey, MetricValue } from "../../../service/src/contract";
import type { Translator } from "../i18n/translator";

/** Missing values are always shown as a dash, never as zero. */
export const EMPTY_VALUE = "—";

export type TimeRangeKey = "1h" | "24h" | "7d";

export const TIME_RANGES: readonly TimeRangeKey[] = ["1h", "24h", "7d"];

export const TIME_RANGE_MS: Record<TimeRangeKey, number> = {
  "1h": 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
};

export function isFiniteNumber(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function localeTag(locale: string): string {
  return locale.toLowerCase().startsWith("zh") ? "zh-CN" : "en-US";
}

export function formatInteger(value: number | null | undefined, locale: string): string {
  if (!isFiniteNumber(value)) return EMPTY_VALUE;
  return new Intl.NumberFormat(localeTag(locale), { maximumFractionDigits: 0 }).format(value);
}

export function formatDecimal(
  value: number | null | undefined,
  locale: string,
  maxFractionDigits = 1,
): string {
  if (!isFiniteNumber(value)) return EMPTY_VALUE;
  return new Intl.NumberFormat(localeTag(locale), {
    maximumFractionDigits: maxFractionDigits,
  }).format(value);
}

export function formatMs(value: number | null | undefined, locale: string): string {
  if (!isFiniteNumber(value)) return EMPTY_VALUE;
  if (Math.abs(value) < 1000) {
    return `${new Intl.NumberFormat(localeTag(locale), { maximumFractionDigits: 1 }).format(value)} ms`;
  }
  return `${new Intl.NumberFormat(localeTag(locale), { maximumFractionDigits: 2 }).format(value / 1000)} s`;
}

export function formatSeconds(value: number | null | undefined, locale: string): string {
  if (!isFiniteNumber(value)) return EMPTY_VALUE;
  if (Math.abs(value) < 60) {
    return `${new Intl.NumberFormat(localeTag(locale), { maximumFractionDigits: 1 }).format(value)} s`;
  }
  const totalSeconds = Math.round(Math.abs(value));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const sign = value < 0 ? "-" : "";
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return `${sign}${hours}h ${String(rest).padStart(2, "0")}m`;
  }
  return `${sign}${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

/** Formats a 0..1 ratio as a percentage. */
export function formatRatioPercent(
  ratio: number | null | undefined,
  locale: string,
  maxFractionDigits = 1,
): string {
  if (!isFiniteNumber(ratio)) return EMPTY_VALUE;
  return `${new Intl.NumberFormat(localeTag(locale), { maximumFractionDigits: maxFractionDigits }).format(ratio * 100)}%`;
}

/** Formats a value that is already expressed in percent (e.g. 92 -> 92%). */
export function formatPercentValue(
  value: number | null | undefined,
  locale: string,
  maxFractionDigits = 1,
): string {
  if (!isFiniteNumber(value)) return EMPTY_VALUE;
  return `${new Intl.NumberFormat(localeTag(locale), { maximumFractionDigits: maxFractionDigits }).format(value)}%`;
}

export function formatBytes(bytes: number | null | undefined, locale: string): string {
  if (!isFiniteNumber(bytes)) return EMPTY_VALUE;
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let value = Math.abs(bytes);
  let unitIndex = 0;
  while (value >= 1000 && unitIndex < units.length - 1) {
    value /= 1000;
    unitIndex += 1;
  }
  const formatted = new Intl.NumberFormat(localeTag(locale), {
    maximumFractionDigits: value >= 100 ? 0 : 1,
  }).format(value);
  return `${bytes < 0 ? "-" : ""}${formatted} ${units[unitIndex]}`;
}

export function formatMetricValue(metric: MetricKey, value: MetricValue, locale: string): string {
  switch (metric) {
    case "response_ms":
      return formatMs(value, locale);
    case "uptime_sec":
    case "longest_tx_sec":
    case "longest_query_sec":
    case "replication_lag_sec":
      return formatSeconds(value, locale);
    case "rollback_ratio":
    case "cache_hit_ratio":
    case "temp_disk_ratio":
      return formatRatioPercent(value, locale, 2);
    case "total_size_bytes":
      return formatBytes(value, locale);
    case "connections_used":
    case "connections_max":
    case "sessions_active":
    case "sessions_idle":
    case "sessions_idle_in_tx":
    case "lock_waiters":
    case "deadlocks_delta":
      return formatInteger(value, locale);
    case "tps":
    case "qps":
      return formatDecimal(value, locale, 1);
    default:
      return formatDecimal(value, locale, 2);
  }
}

export function formatTimeAgo(timestamp: number, now: number, t: Translator): string {
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000));
  if (seconds < 45) return t("time.justNow");
  if (seconds < 60) return t("time.secondsAgo", { count: seconds });
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t("time.minutesAgo", { count: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t("time.hoursAgo", { count: hours });
  const days = Math.round(hours / 24);
  return t("time.daysAgo", { count: days });
}

export function formatTimeUntil(timestamp: number, now: number, t: Translator): string {
  const seconds = Math.max(0, Math.round((timestamp - now) / 1000));
  if (seconds < 45) return t("time.justNow");
  if (seconds < 60) return t("time.inSeconds", { count: seconds });
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t("time.inMinutes", { count: minutes });
  const hours = Math.round(minutes / 60);
  return t("time.inHours", { count: hours });
}

export function formatDateTime(timestamp: number, locale: string): string {
  return new Intl.DateTimeFormat(localeTag(locale), {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

export function formatTimeOfDay(timestamp: number, locale: string): string {
  return new Intl.DateTimeFormat(localeTag(locale), {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

export function formatAxisTime(timestamp: number, range: TimeRangeKey, locale: string): string {
  if (range === "7d") {
    return new Intl.DateTimeFormat(localeTag(locale), {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(timestamp));
  }
  return formatTimeOfDay(timestamp, locale);
}
