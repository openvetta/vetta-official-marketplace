import { STATS_HISTORY } from "../../../domain/docker-store";

export const CPU_CEILINGS = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100] as const;

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;
const TIB = 1024 ** 4;

export const MEMORY_CEILINGS: readonly number[] = [
  64 * MIB, 128 * MIB, 256 * MIB, 512 * MIB,
  1 * GIB, 2 * GIB, 4 * GIB, 8 * GIB, 16 * GIB, 32 * GIB, 64 * GIB, 128 * GIB, 256 * GIB, 512 * GIB,
  1 * TIB
];

/** The curve may use up to 80% of the ceiling; lowering needs it to fit under the smaller bucket. */
export const CEILING_FIT_RATIO = 0.8;

/**
 * Pick a y-axis ceiling from fixed buckets. Raises as soon as data exceeds the ceiling; lowers only
 * when the peak would fit the next smaller bucket with headroom, so bucket edges do not cause jumps.
 */
export function nextCeiling(current: number | null, max: number, ceilings: readonly number[]): number {
  const list = ceilings;
  if (!list.length) return Math.max(max, 1);
  const smallestAtLeast = (value: number): number => list.find((bucket) => bucket >= value) ?? list[list.length - 1]!;
  if (current === null) return smallestAtLeast(Math.max(max, 0));
  const active = list.find((bucket) => bucket >= current) ?? list[list.length - 1]!;
  if (max > active) {
    const next = smallestAtLeast(max);
    return next >= max ? next : max;
  }
  const wanted = smallestAtLeast(max / CEILING_FIT_RATIO);
  return wanted < active ? wanted : active;
}

export interface ChartSample {
  at: number;
  value: number;
}

export interface ChartWindow<T extends ChartSample = ChartSample> {
  start: number;
  end: number;
  samples: T[];
}

/**
 * The visible time window: the latest `capacity` samples; while the history spans less than
 * `minWindowMs`, the window stays at `minWindowMs` and the curve grows in from the right. Once the
 * data is longer than that, the window grows with the history until `capacity` samples are shown.
 */
export function chartWindow<T extends ChartSample>(samples: readonly T[], capacity = STATS_HISTORY, minWindowMs = 60_000): ChartWindow<T> {
  if (samples.length === 0) return { start: 0, end: 0, samples: [] };
  const ordered = [...samples].sort((left, right) => left.at - right.at).slice(-capacity);
  const end = ordered[ordered.length - 1]!.at;
  const first = ordered[0]!.at;
  const span = end - first;
  const start = span < minWindowMs ? end - minWindowMs : first;
  return { start, end, samples: ordered };
}
