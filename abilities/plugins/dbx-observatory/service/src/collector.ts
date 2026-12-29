import {
  emptyMetricValues,
  type BlockingEntry,
  type CapabilityLimitationCode,
  type DatabaseCapacityEntry,
  type DbEngine,
  type MetricValues,
  type ReplicationState,
  type SlowQueryEntry,
  type TableCapacityEntry,
} from "./contract";
import { ServiceFailureError } from "./service-error";

/**
 * Collector boundary implemented by the metrics module (and by fakes in tests).
 * Everything the sampler needs from SQL lives behind this interface.
 */
export interface CollectorConnection {
  id: string;
  engine: DbEngine;
  dbType: string;
  database: string | null;
}

export interface CollectorCounters {
  uptimeSec: number | null;
  commits: number | null;
  rollbacks: number | null;
  queryCalls: number | null;
  cacheHits: number | null;
  cacheMisses: number | null;
  tmpTables: number | null;
  tmpDiskTables: number | null;
  tempFiles: number | null;
  tempBytes: number | null;
  deadlocks: number | null;
  statsReset: string | null;
}

export function emptyCollectorCounters(): CollectorCounters {
  return {
    uptimeSec: null,
    commits: null,
    rollbacks: null,
    queryCalls: null,
    cacheHits: null,
    cacheMisses: null,
    tmpTables: null,
    tmpDiskTables: null,
    tempFiles: null,
    tempBytes: null,
    deadlocks: null,
    statsReset: null,
  };
}

export interface CollectorVersion {
  major: number;
  minor: number;
  patch: number;
  raw: string;
}

/** Persisted collector knowledge about one connection; not part of the wire contract. */
export interface CollectorConnectionState {
  engine?: DbEngine;
  version?: CollectorVersion | null;
  serverVersion?: string | null;
  pgStatStatementsSchema?: string | null;
  pgStatStatementsPreloaded?: boolean | null;
  pgStatStatementsUsable?: boolean;
  pgIsStandby?: boolean | null;
  slowQueriesUsable?: boolean;
  mysqlDegraded?: boolean;
  mysqlPrimaryRetryAt?: number | null;
}

export interface CoreCollectContext {
  now: number;
  intervalSec: number;
  previousCounters: CollectorCounters | null;
  previousAt: number | null;
  previousState?: CollectorConnectionState | null;
}

export interface CollectorCoreResult {
  serverVersion: string | null;
  metrics: MetricValues;
  counters: CollectorCounters;
  limitations: CapabilityLimitationCode[];
  state?: CollectorConnectionState;
  /** Internal alert inputs; intentionally not MetricKeys and not in the contract. */
  longestLockWaitSec?: number | null;
  longestIdleInTxSec?: number | null;
  cacheAccessesDelta?: number | null;
  tempTablesDelta?: number | null;
  truncated?: boolean;
}

export interface CollectorSlowQueriesResult {
  ok?: boolean;
  entries: SlowQueryEntry[];
  limitations: CapabilityLimitationCode[];
  truncated?: boolean;
}

export interface CollectorDatabaseCapacityResult {
  ok?: boolean;
  databases: DatabaseCapacityEntry[];
  totalSizeBytes: number | null;
  /** MySQL may return its instance-wide tables with the hourly capacity query. */
  tables?: TableCapacityEntry[];
  tablesDatabase?: string | null;
  limitations: CapabilityLimitationCode[];
  truncated?: boolean;
}

export interface CollectorTableCapacityResult {
  ok?: boolean;
  tables: TableCapacityEntry[];
  limitations: CapabilityLimitationCode[];
  truncated?: boolean;
}

export interface CollectorBlockingResult {
  ok?: boolean;
  entries: BlockingEntry[];
  limitations: CapabilityLimitationCode[];
  truncated?: boolean;
}

export interface CollectorReplicationResult {
  ok?: boolean;
  state: ReplicationState;
  lagSec: number | null;
  limitations: CapabilityLimitationCode[];
  truncated?: boolean;
}

export interface Collector {
  collectCore(connection: CollectorConnection, context: CoreCollectContext): Promise<CollectorCoreResult>;
  collectSlowQueries(
    connection: CollectorConnection,
    context: { now: number },
  ): Promise<CollectorSlowQueriesResult>;
  collectDatabaseCapacity(
    connection: CollectorConnection,
    context: { now: number },
  ): Promise<CollectorDatabaseCapacityResult>;
  collectTableCapacity(
    connection: CollectorConnection,
    database: string,
    context: { now: number },
  ): Promise<CollectorTableCapacityResult>;
  collectBlocking(connection: CollectorConnection, context: { now: number }): Promise<CollectorBlockingResult>;
  collectReplication(
    connection: CollectorConnection,
    context: { now: number },
  ): Promise<CollectorReplicationResult>;
}

/** Placeholder used by the service build until the real metrics adapter is wired in. */
export function createStubCollector(): Collector {
  const unavailable = (): never => {
    throw new ServiceFailureError("query_failed", "The metrics collector is not connected yet.");
  };
  return {
    async collectCore() {
      return unavailable();
    },
    async collectSlowQueries() {
      return unavailable();
    },
    async collectDatabaseCapacity() {
      return unavailable();
    },
    async collectTableCapacity() {
      return unavailable();
    },
    async collectBlocking() {
      return unavailable();
    },
    async collectReplication() {
      return unavailable();
    },
  };
}

export function normalizeCoreMetrics(metrics: Partial<MetricValues> | MetricValues): MetricValues {
  return { ...emptyMetricValues(), ...metrics };
}

/** Fills deltaCalls/deltaTotalMs against the previous slow-query snapshot. */
export function applySlowQueryDeltas(
  previous: readonly SlowQueryEntry[] | null | undefined,
  current: readonly SlowQueryEntry[],
  now: number,
  connectionId: string,
): SlowQueryEntry[] {
  const previousByKey = new Map<string, SlowQueryEntry>();
  for (const entry of previous ?? []) {
    previousByKey.set(slowQueryKey(entry), entry);
  }
  return current.map((entry) => {
    const key = slowQueryKey(entry);
    const before = previousByKey.get(key);
    let deltaCalls: number | null = null;
    let deltaTotalMs: number | null = null;
    if (before) {
      if (before.calls !== null && entry.calls !== null && entry.calls >= before.calls) {
        deltaCalls = entry.calls - before.calls;
      }
      if (before.totalMs !== null && entry.totalMs !== null && entry.totalMs >= before.totalMs) {
        deltaTotalMs = entry.totalMs - before.totalMs;
      }
    }
    return {
      ...entry,
      connectionId: entry.connectionId || connectionId,
      capturedAt: entry.capturedAt || now,
      deltaCalls,
      deltaTotalMs,
    };
  });
}

function slowQueryKey(entry: SlowQueryEntry): string {
  return entry.queryId ?? `${entry.database ?? ""}|${entry.template}`;
}
