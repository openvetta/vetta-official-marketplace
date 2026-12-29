import {
  emptyMetricValues,
  type BlockingEntry,
  type CapabilityLimitationCode,
  type DatabaseCapacityEntry,
  type DbxConnectionRecord,
  type DbxMcpStatus,
  type MetricValues,
  type ReplicationState,
  type SlowQueryEntry,
  type TableCapacityEntry,
} from "../../src/contract";
import {
  emptyCollectorCounters,
  type Collector,
  type CollectorBlockingResult,
  type CollectorCoreResult,
  type CollectorDatabaseCapacityResult,
  type CollectorReplicationResult,
  type CollectorSlowQueriesResult,
  type CollectorTableCapacityResult,
} from "../../src/collector";
import type { ConnectionsClient } from "../../src/observatory-service";

export interface FakeCollector extends Collector {
  calls: Array<{ method: string; connectionId: string; database?: string }>;
}

export function createFakeCollector(overrides: Partial<Collector> = {}): FakeCollector {
  const calls: FakeCollector["calls"] = [];
  const base: Collector = {
    async collectCore(): Promise<CollectorCoreResult> {
      return {
        serverVersion: "16.10",
        metrics: {
          ...emptyMetricValues(),
          response_ms: 12,
          uptime_sec: 10_000,
          connections_used: 4,
          connections_max: 100,
          sessions_active: 1,
          sessions_idle: 3,
          sessions_idle_in_tx: 0,
          longest_tx_sec: 1,
          longest_query_sec: 0.5,
          lock_waiters: 0,
          tps: 5,
          qps: 50,
          rollback_ratio: 0,
          cache_hit_ratio: 0.99,
          deadlocks_delta: 0,
          temp_disk_ratio: 0,
          total_size_bytes: 1_000,
          replication_lag_sec: null,
        },
        counters: emptyCollectorCounters(),
        limitations: [],
      };
    },
    async collectSlowQueries(): Promise<CollectorSlowQueriesResult> {
      return { entries: [], limitations: [] };
    },
    async collectDatabaseCapacity(): Promise<CollectorDatabaseCapacityResult> {
      return { databases: [], totalSizeBytes: null, tables: [], limitations: [] };
    },
    async collectTableCapacity(): Promise<CollectorTableCapacityResult> {
      return { tables: [], limitations: [] };
    },
    async collectBlocking(): Promise<CollectorBlockingResult> {
      return { entries: [], limitations: [] };
    },
    async collectReplication(): Promise<CollectorReplicationResult> {
      return { state: "not_configured", lagSec: null, limitations: [] };
    },
  };
  const collectCore = overrides.collectCore ?? base.collectCore;
  const collectSlowQueries = overrides.collectSlowQueries ?? base.collectSlowQueries;
  const collectDatabaseCapacity = overrides.collectDatabaseCapacity ?? base.collectDatabaseCapacity;
  const collectTableCapacity = overrides.collectTableCapacity ?? base.collectTableCapacity;
  const collectBlocking = overrides.collectBlocking ?? base.collectBlocking;
  const collectReplication = overrides.collectReplication ?? base.collectReplication;
  const merged: Collector = {
    async collectCore(connection, context) {
      calls.push({ method: "core", connectionId: connection.id });
      return collectCore(connection, context);
    },
    async collectSlowQueries(connection, context) {
      calls.push({ method: "slow", connectionId: connection.id });
      return collectSlowQueries(connection, context);
    },
    async collectDatabaseCapacity(connection, context) {
      calls.push({ method: "capacity", connectionId: connection.id });
      return collectDatabaseCapacity(connection, context);
    },
    async collectTableCapacity(connection, database, context) {
      calls.push({ method: "tables", connectionId: connection.id, database });
      return collectTableCapacity(connection, database, context);
    },
    async collectBlocking(connection, context) {
      calls.push({ method: "blocking", connectionId: connection.id });
      return collectBlocking(connection, context);
    },
    async collectReplication(connection, context) {
      calls.push({ method: "replication", connectionId: connection.id });
      return collectReplication(connection, context);
    },
  };
  return Object.assign(merged, { calls });
}

export interface FakeConnectionsClient extends ConnectionsClient {
  listCalls: number;
  closed: boolean;
  records: DbxConnectionRecord[];
  setStatus(status: DbxMcpStatus): void;
}

export function createFakeConnectionsClient(
  records: DbxConnectionRecord[] = [],
  initialStatus?: Partial<DbxMcpStatus>,
): FakeConnectionsClient {
  let status: DbxMcpStatus = {
    state: "ready",
    path: "/fixture/dbx-mcp",
    version: "0.0.0",
    lastError: null,
    ...initialStatus,
  };
  const client: FakeConnectionsClient = {
    listCalls: 0,
    closed: false,
    records,
    async listConnections() {
      client.listCalls += 1;
      return client.records;
    },
    async probe() {
      return status;
    },
    getStatus() {
      return client.closed ? { ...status, state: "closed" } : status;
    },
    async close() {
      client.closed = true;
    },
    setStatus(next) {
      status = next;
    },
  };
  return client;
}

export function connectionRecord(overrides: Partial<DbxConnectionRecord> & { id: string }): DbxConnectionRecord {
  return {
    name: overrides.name ?? `Fixture ${overrides.id}`,
    dbType: overrides.dbType ?? "postgres",
    host: overrides.host ?? "db.fixture.invalid",
    port: overrides.port ?? 5432,
    database: overrides.database ?? "fixture_app",
    groupPath: overrides.groupPath ?? [],
    note: overrides.note ?? null,
    ...overrides,
  };
}

export function metricValues(overrides: Partial<MetricValues> = {}): MetricValues {
  return {
    ...emptyMetricValues(),
    response_ms: 10,
    uptime_sec: 10_000,
    connections_used: 5,
    connections_max: 100,
    sessions_active: 1,
    sessions_idle: 2,
    sessions_idle_in_tx: 0,
    longest_tx_sec: 1,
    longest_query_sec: 0.5,
    lock_waiters: 0,
    tps: 3,
    qps: 30,
    rollback_ratio: 0,
    cache_hit_ratio: 0.99,
    deadlocks_delta: 0,
    temp_disk_ratio: 0,
    total_size_bytes: 1_000,
    replication_lag_sec: null,
    ...overrides,
  };
}

export function databaseCapacity(database = "fixture_app"): DatabaseCapacityEntry {
  return { connectionId: "fixture-pg", database, sizeBytes: 1_000, capturedAt: 1_000 };
}

export function tableCapacity(table = "orders", database: string | null = "fixture_app"): TableCapacityEntry {
  return {
    connectionId: "fixture-pg",
    database,
    schema: "public",
    table,
    totalBytes: 1_000,
    tableBytes: 800,
    indexBytes: 200,
    freeBytes: 0,
    estimatedRows: 100,
    deadTuples: 0,
    deadTupleRatio: 0,
    capturedAt: 1_000,
  };
}

export function slowQuery(queryId = "q1", overrides: Partial<SlowQueryEntry> = {}): SlowQueryEntry {
  return {
    connectionId: "fixture-pg",
    database: "fixture_app",
    queryId,
    template: "SELECT * FROM fixture_table WHERE id = $1",
    calls: 10,
    totalMs: 100,
    meanMs: 10,
    maxMs: 50,
    rowsExamined: 10,
    rowsSent: 10,
    noIndexUsed: 0,
    tempDiskTables: 0,
    deltaCalls: null,
    deltaTotalMs: null,
    capturedAt: 1_000,
    ...overrides,
  };
}

export function blockingEntry(connectionId = "fixture-pg"): BlockingEntry {
  return {
    connectionId,
    waitingSessionId: "101",
    blockingSessionIds: ["102"],
    waitSec: 12,
    blockingTxSec: 30,
    database: "fixture_app",
    table: "orders",
    capturedAt: 1_000,
  };
}

export function replicationState(state: ReplicationState, lagSec: number | null = null) {
  return { state, lagSec };
}

export function limitations(codes: CapabilityLimitationCode[]): { limitations: CapabilityLimitationCode[] } {
  return { limitations: codes };
}
