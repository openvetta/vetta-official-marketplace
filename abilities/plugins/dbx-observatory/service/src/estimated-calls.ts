import type { DbEngine, ObservatorySettings } from "./contract";

const SECONDS_PER_DAY = 86_400;
const SLOW_QUERY_INTERVAL_SEC = 15 * 60;
const CAPACITY_INTERVAL_SEC = 60 * 60;
const REPLICATION_PROBE_INTERVAL_SEC = 60 * 60;
const REPLICATION_ACTIVE_INTERVAL_SEC = 15 * 60;

export interface EstimateConnectionContext {
  engine?: DbEngine | null;
  /** False when the connection has no usable slow-query source (default true). */
  slowQueriesAvailable?: boolean;
  /** True once a replication setup has been observed. */
  replicationConfigured?: boolean;
}

export interface EstimateContext {
  connections?: Record<string, EstimateConnectionContext>;
}

/**
 * Number of core rounds in a day that are due for an auxiliary query with cadenceSec.
 * The first round is always due (no previous run), then the scheduler waits until the
 * cadence has elapsed, so a core interval longer than the cadence runs it every round.
 */
function auxiliaryCallsPerDay(roundsPerDay: number, intervalSec: number, cadenceSec: number): number {
  if (roundsPerDay <= 0) return 0;
  const roundsPerAuxiliary = Math.max(1, Math.ceil(cadenceSec / Math.max(1, intervalSec)));
  return 1 + Math.floor((roundsPerDay - 1) / roundsPerAuxiliary);
}

/**
 * Estimates dbx_query calls per day for enabled connections, based on the actual
 * scheduler rhythm. dbx_list_connections calls are intentionally ignored.
 */
export function estimateDailyCalls(
  settings: ObservatorySettings,
  context: EstimateContext = {},
): number {
  const intervalSec = Math.max(1, settings.sampleIntervalSec);
  const roundsPerDay = Math.max(1, Math.ceil(SECONDS_PER_DAY / intervalSec));
  const enabledIds = Object.entries(settings.connections)
    .filter(([, value]) => value.enabled)
    .map(([id]) => id);
  let total = 0;
  for (const id of enabledIds) {
    const connection = context.connections?.[id] ?? {};
    total += roundsPerDay;
    if (connection.slowQueriesAvailable !== false) {
      total += auxiliaryCallsPerDay(roundsPerDay, intervalSec, SLOW_QUERY_INTERVAL_SEC);
    }
    const capacityOccurrences = auxiliaryCallsPerDay(roundsPerDay, intervalSec, CAPACITY_INTERVAL_SEC);
    total += capacityOccurrences * (connection.engine === "postgres" ? 2 : 1);
    const replicationCadence = connection.replicationConfigured
      ? REPLICATION_ACTIVE_INTERVAL_SEC
      : REPLICATION_PROBE_INTERVAL_SEC;
    total += auxiliaryCallsPerDay(roundsPerDay, intervalSec, replicationCadence);
  }
  return total;
}
