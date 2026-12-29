import type { SeriesPoint } from "../../service/src/contract";

export interface SeriesPointSummary {
  timestamp: number;
  value: number | null;
}

export interface SeriesSummary {
  pointCount: number;
  nonNullCount: number;
  nullCount: number;
  /** Most recent non-null observation, or null when every point is null. */
  latest: SeriesPointSummary | null;
  /** Final point in the range, which may have a null value. */
  lastPoint: SeriesPointSummary | null;
  min: number | null;
  max: number | null;
  average: number | null;
  change: { from: SeriesPointSummary; to: SeriesPointSummary; absolute: number; percent: number | null } | null;
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function summarizeSeries(points: readonly SeriesPoint[]): SeriesSummary {
  const nonNull = points.filter(
    (point): point is { timestamp: number; value: number } =>
      point.value !== null && Number.isFinite(point.value),
  );
  const lastPoint = points.at(-1);
  const summary: SeriesSummary = {
    pointCount: points.length,
    nonNullCount: nonNull.length,
    nullCount: points.length - nonNull.length,
    latest: nonNull.length > 0 ? nonNull.at(-1)! : null,
    lastPoint: lastPoint ? { timestamp: lastPoint.timestamp, value: lastPoint.value } : null,
    min: null,
    max: null,
    average: null,
    change: null,
  };
  if (nonNull.length === 0) return summary;

  let min = nonNull[0]!.value;
  let max = min;
  let total = 0;
  for (const point of nonNull) {
    if (point.value < min) min = point.value;
    if (point.value > max) max = point.value;
    total += point.value;
  }
  summary.min = min;
  summary.max = max;
  summary.average = round(total / nonNull.length, 4);

  const first = nonNull[0]!;
  const last = nonNull.at(-1)!;
  const absolute = round(last.value - first.value, 4);
  summary.change = {
    from: first,
    to: last,
    absolute,
    percent: first.value !== 0 ? round((absolute / Math.abs(first.value)) * 100, 2) : null,
  };
  return summary;
}

export interface DownsampledSeries {
  points: SeriesPoint[];
  sampled: boolean;
  originalPointCount: number;
}

/** Keeps at most `maxPoints` evenly spaced points (always first and last) to bound output size. */
export function downsampleSeries(points: readonly SeriesPoint[], maxPoints: number): DownsampledSeries {
  if (points.length <= maxPoints || maxPoints < 2) {
    return { points: [...points], sampled: false, originalPointCount: points.length };
  }
  const picked: SeriesPoint[] = [];
  const lastIndex = points.length - 1;
  let previousIndex = -1;
  for (let slot = 0; slot < maxPoints; slot += 1) {
    const index = Math.round((slot * lastIndex) / (maxPoints - 1));
    if (index === previousIndex) continue;
    picked.push(points[index]!);
    previousIndex = index;
  }
  return { points: picked, sampled: true, originalPointCount: points.length };
}
