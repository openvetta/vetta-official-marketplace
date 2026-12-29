import type { SamplingStatus } from "../../service/src/contract";

export type FreshnessStatus = "fresh" | "stale" | "never_collected";

export type FreshnessKind = "metrics" | "slow_queries" | "capacity";

/** Expected collection cadence per data kind, in seconds. Core metrics follow the user's sample interval. */
export const FRESHNESS_CADENCE_SEC: Record<FreshnessKind, number> = {
  metrics: 0,
  slow_queries: 15 * 60,
  capacity: 60 * 60,
};

export interface Freshness {
  kind: FreshnessKind;
  status: FreshnessStatus;
  capturedAt: number | null;
  ageSec: number | null;
  expectedCadenceSec: number;
  staleAfterSec: number;
  note: string | null;
}

const MIN_STALE_AFTER_SEC = 300;
const STALE_INTERVAL_MULTIPLIER = 2.5;

/**
 * A datum is stale once it is older than 2.5x its expected cadence, where the expected
 * cadence is the larger of the data kind's own cadence (metrics: sample interval,
 * slow queries: 15 min, capacity: 60 min) and the configured sample interval.
 */
export function staleAfterSec(intervalSec: number, kind: FreshnessKind = "metrics"): number {
  const safeInterval = Number.isFinite(intervalSec) && intervalSec > 0 ? intervalSec : 300;
  const expected = Math.max(FRESHNESS_CADENCE_SEC[kind], safeInterval);
  return Math.max(MIN_STALE_AFTER_SEC, Math.ceil(expected * STALE_INTERVAL_MULTIPLIER));
}

export function expectedCadenceSec(intervalSec: number, kind: FreshnessKind = "metrics"): number {
  const safeInterval = Number.isFinite(intervalSec) && intervalSec > 0 ? intervalSec : 300;
  return Math.max(FRESHNESS_CADENCE_SEC[kind], safeInterval);
}

export function describeFreshness(
  capturedAt: number | null,
  now: number,
  sampling: SamplingStatus,
  subject = "sample",
  kind: FreshnessKind = "metrics",
): Freshness {
  const cadence = expectedCadenceSec(sampling.intervalSec, kind);
  const threshold = staleAfterSec(sampling.intervalSec, kind);
  if (capturedAt === null || !Number.isFinite(capturedAt)) {
    return {
      kind,
      status: "never_collected",
      capturedAt: null,
      ageSec: null,
      expectedCadenceSec: cadence,
      staleAfterSec: threshold,
      note: `No ${subject} has been stored yet for this connection. Wait for a collection round or ask the user to enable the connection in the DBX Observatory workspace view.`,
    };
  }
  const ageMs = Math.max(0, now - capturedAt);
  const ageSec = Math.round(ageMs / 1000);
  if (ageMs > threshold * 1000) {
    return {
      kind,
      status: "stale",
      capturedAt,
      ageSec,
      expectedCadenceSec: cadence,
      staleAfterSec: threshold,
      note: `Data is stale: the last ${subject} is ${ageSec}s old, older than the ${threshold}s threshold for this data kind (expected every ${cadence}s). Collection may have stopped (Vetta was closed or a round failed); do not treat these values as current.`,
    };
  }
  return {
    kind,
    status: "fresh",
    capturedAt,
    ageSec,
    expectedCadenceSec: cadence,
    staleAfterSec: threshold,
    note: null,
  };
}
