import {
  METRIC_KEYS,
  type MetricKey,
  type SeriesQuery,
  type SeriesResponse,
  type SeriesPoint,
  type TimeRange,
} from "./contract";
import type { HistorySample } from "./history-store";
import { ServiceFailureError } from "./service-error";

export const MAX_SERIES_POINTS = 600;

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function mergeRanges(ranges: TimeRange[]): TimeRange[] {
  if (ranges.length === 0) return [];
  const sorted = [...ranges].sort((left, right) => left.from - right.from);
  const merged: TimeRange[] = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (last && range.from <= last.to) {
      last.to = Math.max(last.to, range.to);
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

/**
 * Detects uncovered intervals in [from, to) using each sample's own intervalSec.
 * A gap between two samples is only reported when their distance exceeds
 * max(previous interval, next interval), so changing the collection interval
 * does not turn old sparse samples into fake gaps.
 */
export function computeGaps(
  samples: readonly HistorySample[],
  from: number,
  to: number,
): TimeRange[] {
  if (to <= from) return [];
  const inRange = [...samples]
    .filter((sample) => sample.timestamp < to)
    .sort((left, right) => left.timestamp - right.timestamp);
  if (inRange.length === 0) return [{ from, to }];

  const gaps: TimeRange[] = [];
  const first = inRange[0]!;
  const firstIntervalMs = first.intervalSec * 1_000;
  if (first.timestamp - from > firstIntervalMs) {
    gaps.push({ from, to: first.timestamp });
  }

  for (let index = 0; index < inRange.length - 1; index += 1) {
    const previous = inRange[index]!;
    const next = inRange[index + 1]!;
    const expectedMax = Math.max(previous.intervalSec, next.intervalSec) * 1_000;
    const distance = next.timestamp - previous.timestamp;
    if (distance > expectedMax) {
      const gapFrom = Math.max(from, previous.timestamp + previous.intervalSec * 1_000);
      const gapTo = Math.min(to, next.timestamp);
      if (gapTo > gapFrom) gaps.push({ from: gapFrom, to: gapTo });
    }
  }

  const last = inRange.at(-1)!;
  const coveredUntil = last.timestamp + last.intervalSec * 1_000;
  if (to > coveredUntil) {
    gaps.push({ from: Math.max(from, coveredUntil), to });
  }
  return mergeRanges(gaps.filter((gap) => gap.to > gap.from));
}

function samplesForMetric(samples: readonly HistorySample[], metric: MetricKey): HistorySample[] {
  if (metric === "total_size_bytes") {
    return samples.filter(
      (sample) => sample.scope === "capacity" || (sample.scope !== "replication" && sample.values[metric] !== null),
    );
  }
  if (metric === "replication_lag_sec") {
    return samples.filter(
      (sample) => sample.scope === "replication" || (sample.scope !== "capacity" && sample.values[metric] !== null),
    );
  }
  return samples.filter((sample) => sample.scope === undefined || sample.scope === "core");
}

function expectedCadenceSec(samples: readonly HistorySample[], fallback: number): number {
  const intervals = samples
    .map((sample) => sample.intervalSec)
    .filter((value) => Number.isFinite(value) && value > 0);
  return intervals.length > 0 ? Math.min(...intervals) : fallback;
}

export function buildSeriesResponse(
  query: SeriesQuery,
  samples: readonly HistorySample[],
  metric: MetricKey = query.metric,
): SeriesResponse {
  if (!Number.isFinite(query.from) || !Number.isFinite(query.to) || query.to <= query.from) {
    throw new ServiceFailureError("invalid_request", "from must be earlier than to.");
  }
  if (!METRIC_KEYS.includes(query.metric)) {
    throw new ServiceFailureError("invalid_request", "Unknown metric.");
  }
  const selected = samplesForMetric(samples, query.metric);
  const rangeMs = query.to - query.from;
  const defaultStepSec =
    query.metric === "total_size_bytes"
      ? expectedCadenceSec(selected, 3_600)
      : query.metric === "replication_lag_sec"
        ? expectedCadenceSec(selected, 3_600)
        : Math.max(60, Math.ceil(rangeMs / 1_000 / MAX_SERIES_POINTS));
  let stepSec = query.stepSec ?? defaultStepSec;
  if (!Number.isFinite(stepSec) || stepSec <= 0) {
    throw new ServiceFailureError("invalid_request", "stepSec must be a positive number.");
  }
  stepSec = Math.max(1, Math.trunc(stepSec));
  const minimumStepSec = Math.ceil(rangeMs / 1_000 / MAX_SERIES_POINTS);
  if (stepSec < minimumStepSec) stepSec = Math.max(1, minimumStepSec);
  const stepMs = stepSec * 1_000;
  const bucketCount = Math.max(1, Math.ceil(rangeMs / stepMs));
  const points: SeriesPoint[] = [];
  for (let index = 0; index < bucketCount; index += 1) {
    const bucketStart = query.from + index * stepMs;
    const bucketEnd = Math.min(bucketStart + stepMs, query.to);
    const values: number[] = [];
    for (const sample of selected) {
      if (sample.timestamp < bucketStart || sample.timestamp >= bucketEnd) continue;
      const value = sample.values[metric];
      if (typeof value === "number" && Number.isFinite(value)) values.push(value);
    }
    points.push({ timestamp: bucketStart, value: average(values) });
  }
  return {
    connectionId: query.connectionId,
    metric,
    from: query.from,
    to: query.to,
    stepSec,
    points,
    gaps: computeGaps(selected, query.from, query.to),
  };
}

/** Median response_ms over the recent samples, used by the slow_response alert rule. */
export function medianResponseMs(samples: readonly HistorySample[]): number | null {
  const values = samples
    .map((sample) => sample.values.response_ms)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value))
    .sort((left, right) => left - right);
  if (values.length === 0) return null;
  const middle = Math.floor(values.length / 2);
  if (values.length % 2 === 1) return values[middle]!;
  return (values[middle - 1]! + values[middle]!) / 2;
}
