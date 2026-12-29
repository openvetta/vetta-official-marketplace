export type QueryKind =
  | "core"
  | "slow_queries"
  | "capacity"
  | "locks"
  | "replication";

/** Default cadence in milliseconds for the 5-minute collection setting. */
export const QUERY_CADENCE_MS = {
  core: 5 * 60 * 1000,
  slowQueries: 15 * 60 * 1000,
  capacity: 60 * 60 * 1000,
  replicationProbe: 60 * 60 * 1000,
  replicationActive: 5 * 60 * 1000,
} as const;

/** Suggested dbx_query timeout_secs per query kind. */
export const QUERY_TIMEOUT_SECS = {
  core: 5,
  slowQueries: 15,
  capacity: 15,
  locks: 5,
  replication: 10,
} as const;

export interface CadenceState {
  now: number;
  lastSlowQueriesAt: number | null;
  lastCapacityAt: number | null;
  lastReplicationProbeAt: number | null;
  /** True once a replication probe found an active replication setup. */
  replicationActive: boolean;
  /** lock_waiters from the latest core sample. */
  lockWaiters: number | null;
}

/**
 * Optional queries that are due for this round. Core is always one query;
 * locks only run when core reports waiters; slow queries every 15 minutes;
 * capacity hourly; replication probed hourly and then every round once found.
 */
export function dueOptionalQueries(state: CadenceState): QueryKind[] {
  const due: QueryKind[] = [];
  if (state.lockWaiters !== null && state.lockWaiters > 0) {
    due.push("locks");
  }
  if (
    state.lastSlowQueriesAt === null ||
    state.now - state.lastSlowQueriesAt >= QUERY_CADENCE_MS.slowQueries
  ) {
    due.push("slow_queries");
  }
  if (
    state.lastCapacityAt === null ||
    state.now - state.lastCapacityAt >= QUERY_CADENCE_MS.capacity
  ) {
    due.push("capacity");
  }
  if (state.replicationActive) {
    due.push("replication");
  } else if (
    state.lastReplicationProbeAt === null ||
    state.now - state.lastReplicationProbeAt >= QUERY_CADENCE_MS.replicationProbe
  ) {
    due.push("replication");
  }
  return due;
}
