import type { CounterSample, PartialMetricValues } from "./metric-types";

export const RATE_REASONS = {
  firstSample: "first_sample",
  intervalOutOfRange: "interval_out_of_range",
  uptimeDecreased: "uptime_decreased",
  statsResetChanged: "stats_reset_changed",
  counterRegressed: "counter_regressed",
  queryCallsRegressed: "query_calls_regressed",
} as const;

export type RateReason = (typeof RATE_REASONS)[keyof typeof RATE_REASONS];

export type RateStatus = "baseline" | "ok" | "reset" | "interval_anomaly";

export interface RateSample {
  /** Epoch milliseconds when the sample was taken. */
  at: number;
  counters: CounterSample;
}

export interface RateOptions {
  /** Intervals shorter than this are rejected as anomalies. Default 10s. */
  minIntervalSec?: number;
  /** Intervals longer than this are rejected as anomalies. Default 2h. */
  maxIntervalSec?: number;
}

export interface RateComputation {
  status: RateStatus;
  metrics: PartialMetricValues;
  reasons: RateReason[];
  regressedCounters: string[];
  intervalSec: number | null;
  /** True when the caller should replace the stored baseline with current. */
  resetBaseline: boolean;
}

const COUNTER_FIELDS = [
  "commits",
  "rollbacks",
  "queryCalls",
  "cacheHits",
  "cacheMisses",
  "tmpTables",
  "tmpDiskTables",
  "tempFiles",
  "tempBytes",
  "deadlocks",
] as const;

/** Counters whose regression invalidates every derived rate. */
const RESET_COUNTER_FIELDS = [
  "commits",
  "rollbacks",
  "cacheHits",
  "cacheMisses",
  "tmpTables",
  "tmpDiskTables",
  "tempFiles",
  "tempBytes",
  "deadlocks",
] as const;

type CounterField = (typeof COUNTER_FIELDS)[number];

function nullDerivedMetrics(): PartialMetricValues {
  return {
    tps: null,
    qps: null,
    rollback_ratio: null,
    cache_hit_ratio: null,
    deadlocks_delta: null,
    temp_disk_ratio: null,
  };
}

function delta(
  previous: CounterSample,
  current: CounterSample,
  field: CounterField,
): number | null {
  const before = previous[field];
  const after = current[field];
  if (before === null || after === null) {
    return null;
  }
  return after - before;
}

/**
 * Derives rate/ratio metrics from two consecutive counter samples.
 *
 * - First sample (previous === null): status baseline, no rates.
 * - Interval outside [minIntervalSec, maxIntervalSec] or non-positive:
 *   status interval_anomaly, caller resets baseline.
 * - Uptime decreased, stats_reset changed, or any counter regressed:
 *   status reset, caller resets baseline (restart / stats reset).
 * - Zero traffic denominator (no transactions / no cache accesses / no temp
 *   tables): the ratio is null, never 0.
 * - deadlocks_delta is the raw counter difference over the interval.
 */
export function computeRates(
  previous: RateSample | null,
  current: RateSample,
  options: RateOptions = {},
): RateComputation {
  const minIntervalSec = options.minIntervalSec ?? 10;
  const maxIntervalSec = options.maxIntervalSec ?? 7200;
  const metrics = nullDerivedMetrics();

  if (previous === null) {
    return {
      status: "baseline",
      metrics,
      reasons: [RATE_REASONS.firstSample],
      regressedCounters: [],
      intervalSec: null,
      resetBaseline: true,
    };
  }

  const intervalSec = (current.at - previous.at) / 1000;
  if (
    !Number.isFinite(intervalSec) ||
    intervalSec <= 0 ||
    intervalSec < minIntervalSec ||
    intervalSec > maxIntervalSec
  ) {
    return {
      status: "interval_anomaly",
      metrics,
      reasons: [RATE_REASONS.intervalOutOfRange],
      regressedCounters: [],
      intervalSec: Number.isFinite(intervalSec) ? intervalSec : null,
      resetBaseline: true,
    };
  }

  const resetReasons: RateReason[] = [];
  const before = previous.counters;
  const after = current.counters;

  if (
    before.uptimeSec !== null &&
    after.uptimeSec !== null &&
    after.uptimeSec < before.uptimeSec
  ) {
    resetReasons.push(RATE_REASONS.uptimeDecreased);
  }
  if (
    before.statsReset !== null &&
    after.statsReset !== null &&
    before.statsReset !== after.statsReset
  ) {
    resetReasons.push(RATE_REASONS.statsResetChanged);
  }
  const regressedCounters: string[] = [];
  for (const field of RESET_COUNTER_FIELDS) {
    const oldValue = before[field];
    const newValue = after[field];
    if (oldValue !== null && newValue !== null && newValue < oldValue) {
      regressedCounters.push(field);
    }
  }
  if (regressedCounters.length > 0) {
    resetReasons.push(RATE_REASONS.counterRegressed);
  }

  // pg_stat_statements evicts entries, so SUM(calls) can legitimately shrink.
  // Only qps becomes unavailable; other counters stay usable.
  const queryCallsRegressed =
    before.queryCalls !== null &&
    after.queryCalls !== null &&
    after.queryCalls < before.queryCalls;
  if (queryCallsRegressed) {
    regressedCounters.push("queryCalls");
  }

  if (resetReasons.length > 0) {
    return {
      status: "reset",
      metrics,
      reasons: queryCallsRegressed
        ? [...resetReasons, RATE_REASONS.queryCallsRegressed]
        : resetReasons,
      regressedCounters,
      intervalSec,
      resetBaseline: true,
    };
  }

  const reasons: RateReason[] = queryCallsRegressed
    ? [RATE_REASONS.queryCallsRegressed]
    : [];
  const commitsDelta = delta(before, after, "commits");
  const rollbacksDelta = delta(before, after, "rollbacks");
  const queryCallsDelta = queryCallsRegressed
    ? null
    : delta(before, after, "queryCalls");
  const cacheHitsDelta = delta(before, after, "cacheHits");
  const cacheMissesDelta = delta(before, after, "cacheMisses");
  const tmpTablesDelta = delta(before, after, "tmpTables");
  const tmpDiskTablesDelta = delta(before, after, "tmpDiskTables");
  const deadlocksDelta = delta(before, after, "deadlocks");

  let tps: number | null = null;
  if (commitsDelta !== null && rollbacksDelta !== null) {
    tps = (commitsDelta + rollbacksDelta) / intervalSec;
  }

  let qps: number | null = null;
  if (queryCallsDelta !== null) {
    qps = queryCallsDelta / intervalSec;
  }

  let rollbackRatio: number | null = null;
  if (commitsDelta !== null && rollbacksDelta !== null) {
    const total = commitsDelta + rollbacksDelta;
    if (total > 0) {
      rollbackRatio = rollbacksDelta / total;
    }
  }

  let cacheHitRatio: number | null = null;
  if (cacheHitsDelta !== null && cacheMissesDelta !== null) {
    const total = cacheHitsDelta + cacheMissesDelta;
    if (total > 0) {
      cacheHitRatio = Math.min(1, Math.max(0, cacheHitsDelta / total));
    }
  }

  let tempDiskRatio: number | null = null;
  if (tmpTablesDelta !== null && tmpDiskTablesDelta !== null) {
    if (tmpTablesDelta > 0) {
      tempDiskRatio = tmpDiskTablesDelta / tmpTablesDelta;
    }
  }

  return {
    status: "ok",
    metrics: {
      tps,
      qps,
      rollback_ratio: rollbackRatio,
      cache_hit_ratio: cacheHitRatio,
      deadlocks_delta: deadlocksDelta,
      temp_disk_ratio: tempDiskRatio,
    },
    reasons,
    regressedCounters,
    intervalSec,
    resetBaseline: false,
  };
}
