import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyMetricValues } from "../src/contract";
import { emptyCollectorCounters } from "../src/collector";
import { ObservatoryService } from "../src/observatory-service";
import { ServiceFailureError } from "../src/service-error";
import {
  connectionRecord,
  createFakeCollector,
  createFakeConnectionsClient,
  type FakeConnectionsClient,
} from "./helpers/fake-collector";

const dirs: string[] = [];
afterEach(async () => {
  vi.useRealTimers();
  while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "dbx-service-"));
  dirs.push(dir);
  return dir;
}

function setup(options: {
  records?: ReturnType<typeof connectionRecord>[];
  now?: () => number;
  collector?: ReturnType<typeof createFakeCollector>;
  dir?: string;
} = {}) {
  const records = options.records ?? [
    connectionRecord({ id: "pg", name: "Fixture PG", note: "private note" }),
    connectionRecord({ id: "mysql", name: "Fixture MySQL", dbType: "mysql", port: 3306, database: "fixture_shop" }),
    connectionRecord({ id: "redis", name: "Fixture Redis", dbType: "redis", port: 6379, database: null }),
  ];
  const client = createFakeConnectionsClient(records);
  const clients: Array<{ path: string | null; client: FakeConnectionsClient }> = [];
  const collector = options.collector ?? createFakeCollector();
  const paths: Array<string | null> = [];
  const factory = (customPath: string | null) => {
    paths.push(customPath);
    const created = createFakeConnectionsClient(records);
    clients.push({ path: customPath, client: created });
    return created;
  };
  const state: { service?: ObservatoryService; dir?: string } = {};
  const create = async () => {
    const dir = options.dir ?? (await tempDir());
    state.dir = dir;
    const service = new ObservatoryService({
      dataDir: dir,
      version: "0.1.0",
      collector,
      createClient: factory,
      clock: options.now ?? (() => Date.parse("2026-01-10T12:00:00.000Z")),
      samplerOptions: { startupStaggerMs: 0 },
    });
    state.service = service;
    return service;
  };
  return { create, state, client, collector, clients, factory, paths };
}

async function expectFailure(promise: Promise<unknown>, code: string) {
  try {
    await promise;
    throw new Error("expected failure");
  } catch (error) {
    expect(error).toBeInstanceOf(ServiceFailureError);
    expect((error as ServiceFailureError).code).toBe(code);
  }
}

describe("ObservatoryService", () => {
  it("caches connections without note, validates settings updates and rebuilds the client for a new path", async () => {
    const { create, state, client, paths, clients } = setup();
    const service = await create();
    const listed = await service.connections({ refresh: true });
    expect(clients[0]!.client.listCalls).toBe(1);
    expect(listed.source).toBe("dbx_mcp");
    expect(listed.connections).toHaveLength(3);
    expect(listed.connections.find((entry) => entry.id === "pg")?.enabled).toBe(false);

    const cacheText = await readFile(join(state.dir!, "connections.json"), "utf8");
    expect(cacheText).not.toContain("private note");
    const cache = JSON.parse(cacheText);
    for (const record of cache.connections) expect("note" in record).toBe(false);

    await expectFailure(service.updateSettings({ sampleIntervalSec: 10 }), "invalid_request");
    await expectFailure(service.updateSettings({ connections: { missing: { enabled: true } } }), "invalid_request");
    await expectFailure(service.updateSettings({ connections: { redis: { enabled: true } } }), "unsupported_engine");

    const updated = await service.updateSettings({
      sampleIntervalSec: 600,
      connections: {
        pg: { enabled: true, environment: "production" },
        mysql: { enabled: true, environment: "development" },
      },
    });
    expect(updated.settings.sampleIntervalSec).toBe(600);
    expect(updated.settings.connections.pg).toEqual({ enabled: true, environment: "production" });
    expect(updated.estimatedDailyCalls).toBeGreaterThan(0);
    const saved = JSON.parse(await readFile(join(state.dir!, "settings.json"), "utf8"));
    expect(saved.sampleIntervalSec).toBe(600);

    const cached = await service.connections({ refresh: false });
    expect(clients[0]!.client.listCalls).toBe(1);
    expect(cached.source).toBe("cache");
    expect(cached.connections.find((entry) => entry.id === "pg")?.enabled).toBe(true);

    const oldClient = clients[0]!.client;
    const rebuilt = await service.updateSettings({ dbxMcpPath: "/custom/dbx-mcp" });
    expect(paths.at(-1)).toBe("/custom/dbx-mcp");
    expect(oldClient.closed).toBe(true);
    expect(rebuilt.settings.dbxMcpPath).toBe("/custom/dbx-mcp");
  });

  it("resumes enabled connections from cache on restart without calling dbx_list_connections", async () => {
    const first = setup();
    const service1 = await first.create();
    await service1.connections({ refresh: true });
    await service1.updateSettings({ connections: { pg: { enabled: true, environment: "production" } } });
    await service1.close();

    const collector = createFakeCollector();
    const second = setup({ collector, dir: first.state.dir });
    const service2 = await second.create();
    await service2.start();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(second.clients[0]!.client.listCalls).toBe(0);
    expect(collector.calls.some((call) => call.method === "core" && call.connectionId === "pg")).toBe(true);
    const summaries = (await service2.connections({ refresh: false })).connections;
    expect(summaries.find((entry) => entry.id === "pg")?.note).toBeNull();
    expect(summaries.find((entry) => entry.id === "pg")?.serverVersion).toBe("16.10");
    await service2.close();
  });

  it("never queries the collector on GET paths except stale per-database capacity", async () => {
    let now = Date.parse("2026-01-10T12:00:00.000Z");
    const tableCalls: string[] = [];
    const collector = createFakeCollector({
      async collectDatabaseCapacity() {
        return {
          databases: [
            { connectionId: "pg", database: "fixture_app", sizeBytes: 1_000, capturedAt: now },
            { connectionId: "pg", database: "fixture_analytics", sizeBytes: 2_000, capturedAt: now },
          ],
          totalSizeBytes: 3_000,
          tables: [],
          limitations: [],
        };
      },
      async collectTableCapacity(_connection, database) {
        tableCalls.push(database);
        return {
          tables: [{
            connectionId: "pg",
            database,
            schema: "public",
            table: "events",
            totalBytes: 100,
            tableBytes: 80,
            indexBytes: 20,
            freeBytes: 0,
            estimatedRows: 10,
            deadTuples: 0,
            deadTupleRatio: 0,
            capturedAt: now,
          }],
          limitations: [],
        };
      },
      async collectSlowQueries() {
        return {
          entries: [{
            connectionId: "pg",
            database: "fixture_app",
            queryId: "q1",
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
            capturedAt: now,
          }],
          limitations: [],
        };
      },
    });
    const { create } = setup({ now: () => now, collector });
    const service = await create();
    await service.connections({ refresh: true });
    await service.updateSettings({ connections: { pg: { enabled: true, environment: "production" }, mysql: { enabled: true } } });
    await service.sampleNow({ connectionId: "pg" });
    expect(collector.calls.map((call) => call.method)).toEqual([
      "core",
      "slow",
      "capacity",
      "replication",
    ]);

    collector.calls.length = 0;
    await service.overview();
    await service.series({ connectionId: "pg", metric: "qps", from: now - 300_000, to: now + 300_000 });
    await service.slowQueries("pg");
    await service.capacity({ connectionId: "pg" });
    await service.blocking("pg");
    service.alerts();
    service.settings();
    expect(collector.calls).toEqual([]);

    const analytics = await service.capacity({ connectionId: "pg", database: "fixture_analytics" });
    expect(tableCalls).toEqual(["fixture_analytics"]);
    expect(analytics.tablesDatabase).toBe("fixture_analytics");
    expect(analytics.tables).toHaveLength(1);
    expect(analytics.totalSizeBytes).toBe(3_000);
    await service.capacity({ connectionId: "pg", database: "fixture_analytics" });
    expect(tableCalls).toEqual(["fixture_analytics"]);
    await expectFailure(service.capacity({ connectionId: "pg", database: "unknown_db" }), "invalid_request");

    now += 60 * 60_000 + 1;
    await service.capacity({ connectionId: "pg", database: "fixture_analytics" });
    expect(tableCalls).toEqual(["fixture_analytics", "fixture_analytics"]);

    const mysql = await service.capacity({ connectionId: "mysql", database: "fixture_shop" });
    expect(mysql.tablesDatabase).toBeNull();
    expect(tableCalls).toHaveLength(2);

    const listed = await service.connections({ refresh: false });
    expect(listed.connections.find((entry) => entry.id === "pg")?.lastSampleAt).toBe(Date.parse("2026-01-10T12:00:00.000Z"));
    expect((await service.slowQueries("pg")).entries[0]?.deltaCalls).toBeNull();
  });


  it("keeps the latest slow queries, capacity and blocking snapshots across restart", async () => {
    const now = Date.parse("2026-01-10T12:00:00.000Z");
    const collector = createFakeCollector({
      async collectCore() {
        return {
          serverVersion: "16.10",
          metrics: { ...emptyMetricValues(), response_ms: 10, uptime_sec: 100, lock_waiters: 1, connections_used: 5, connections_max: 100 },
          counters: {
            uptimeSec: 100,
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
          },
          limitations: [],
        };
      },
      async collectSlowQueries() {
        return { entries: [{ connectionId: "pg", database: "fixture_app", queryId: "q1", template: "SELECT 1", calls: 1, totalMs: 1, meanMs: 1, maxMs: 1, rowsExamined: 1, rowsSent: 1, noIndexUsed: 0, tempDiskTables: 0, deltaCalls: null, deltaTotalMs: null, capturedAt: now }], limitations: [] };
      },
      async collectDatabaseCapacity() {
        return { databases: [{ connectionId: "pg", database: "fixture_app", sizeBytes: 10, capturedAt: now }], totalSizeBytes: 10, tables: [], limitations: [] };
      },
      async collectBlocking() {
        return { entries: [{ connectionId: "pg", waitingSessionId: "1", blockingSessionIds: ["2"], waitSec: 3, blockingTxSec: 4, database: "fixture_app", table: "orders", capturedAt: now }], limitations: [] };
      },
    });
    const first = setup({ collector, now: () => now });
    const service1 = await first.create();
    await service1.connections({ refresh: true });
    await service1.updateSettings({ connections: { pg: { enabled: true, environment: "production" } } });
    await service1.sampleNow({ connectionId: "pg" });
    await service1.close();
    const second = setup({ collector, now: () => now, dir: first.state.dir });
    const service2 = await second.create();
    expect((await service2.slowQueries("pg")).capturedAt).toBe(now);
    expect((await service2.capacity({ connectionId: "pg" })).capturedAt).toBe(now);
    expect((await service2.blocking("pg")).capturedAt).toBe(now);
    expect((await service2.overview()).replication.pg?.state).toBe("not_configured");
    await service2.close();
  });


  it("persists firing alerts across restart without re-triggering them", async () => {
    let now = Date.parse("2026-01-10T12:00:00.000Z");
    const collector = createFakeCollector({
      async collectCore() {
        return {
          serverVersion: "16.10",
          metrics: { ...emptyMetricValues(), response_ms: 12_000, uptime_sec: 10_000, connections_used: 5, connections_max: 100 },
          counters: {
            uptimeSec: 10_000, commits: null, rollbacks: null, queryCalls: null, cacheHits: null, cacheMisses: null,
            tmpTables: null, tmpDiskTables: null, tempFiles: null, tempBytes: null, deadlocks: null, statsReset: null,
          },
          limitations: [],
        };
      },
    });
    const first = setup({ collector, now: () => now });
    const service1 = await first.create();
    await service1.connections({ refresh: true });
    await service1.updateSettings({ connections: { pg: { enabled: true, environment: "production" } } });
    // First round establishes the 24h baseline, then the alert needs two slow rounds.
    await service1.sampleNow({ connectionId: "pg" });
    now += 300_000;
    await service1.sampleNow({ connectionId: "pg" });
    now += 300_000;
    await service1.sampleNow({ connectionId: "pg" });
    const fired = (await service1.alerts()).alerts.find((alert) => alert.rule === "slow_response");
    expect(fired?.state).toBe("firing");
    const triggeredAt = fired!.triggeredAt;
    await service1.close();

    now += 300_000;
    const second = setup({ collector, now: () => now, dir: first.state.dir });
    const service2 = await second.create();
    expect((await service2.alerts()).alerts.find((alert) => alert.rule === "slow_response")?.triggeredAt).toBe(triggeredAt);
    await service2.sampleNow({ connectionId: "pg" });
    const after = (await service2.alerts()).alerts.filter((alert) => alert.rule === "slow_response");
    expect(after).toHaveLength(1);
    expect(after[0]?.triggeredAt).toBe(triggeredAt);
    await service2.close();
  });

  it("validates sampleNow inputs and returns overview with alerts and replication", async () => {
    const { create } = setup();
    const service = await create();
    await service.connections({ refresh: true });
    await expectFailure(service.sampleNow({ connectionId: "missing" }), "not_found");
    await expectFailure(service.sampleNow({ connectionId: "redis" }), "unsupported_engine");
    await expectFailure(service.sampleNow({ connectionId: "pg" }), "invalid_request");
    await service.updateSettings({ connections: { pg: { enabled: true, environment: "production" } } });
    const overview = await service.sampleNow({ connectionId: "pg" });
    expect(overview.connections.find((entry) => entry.id === "pg")?.status).toBe("connected");
    expect(overview.latestSamples.pg?.values.qps).toBe(50);
    expect(overview.sampling.intervalSec).toBe(300);
    expect(overview.replication.pg).toEqual({ state: "not_configured", lagSec: null });
    expect((await service.alerts()).alerts).toEqual([]);

    await service.updateSettings({ connections: { pg: { enabled: false } } });
    await expectFailure(service.sampleNow({ connectionId: "pg" }), "invalid_request");
    await service.close();
  });

  it("keeps core metrics when an optional query fails, retries it hourly and merges the last capacity and replication values", async () => {
    let now = Date.parse("2026-01-10T12:00:00.000Z");
    let capacityFails = false;
    let slowCalls = 0;
    let replicationCalls = 0;
    const collector = createFakeCollector({
      async collectCore() {
        return {
          serverVersion: "16.10",
          metrics: { ...emptyMetricValues(), response_ms: 10, uptime_sec: 100 },
          counters: emptyCollectorCounters(),
          limitations: [],
        };
      },
      async collectSlowQueries() {
        slowCalls += 1;
        throw new ServiceFailureError("query_failed", "permission denied for relation pg_stat_statements");
      },
      async collectDatabaseCapacity() {
        if (capacityFails) {
          throw new ServiceFailureError("query_failed", "permission denied for schema fixture_app");
        }
        return {
          databases: [{ connectionId: "pg", database: "fixture_app", sizeBytes: 3_000, capturedAt: now }],
          totalSizeBytes: 3_000,
          tables: [],
          limitations: [],
        };
      },
      async collectReplication() {
        replicationCalls += 1;
        return { state: "replicating", lagSec: 5, limitations: [] };
      },
    });
    const { create } = setup({ now: () => now, collector });
    const service = await create();
    await service.connections({ refresh: true });
    await service.updateSettings({ connections: { pg: { enabled: true, environment: "production" } } });

    const first = await service.sampleNow({ connectionId: "pg" });
    expect(first.connections.find((entry) => entry.id === "pg")?.lastSampleAt).toBe(now);
    expect(first.latestSamples.pg?.values.response_ms).toBe(10);
    // The overview carries the last successfully captured capacity and replication values.
    expect(first.latestSamples.pg?.values.total_size_bytes).toBe(3_000);
    expect(first.latestSamples.pg?.values.replication_lag_sec).toBe(5);
    expect(first.limitations.pg?.map((item) => item.code)).toContain("slow_queries_unavailable");
    expect(slowCalls).toBe(1);
    expect(replicationCalls).toBe(1);

    // Next round: the optional capacity query fails, core still succeeds.
    now += 300_000;
    capacityFails = true;
    const second = await service.sampleNow({ connectionId: "pg" });
    expect(second.latestSamples.pg?.values.response_ms).toBe(10);
    expect(second.connections.find((entry) => entry.id === "pg")?.status).toBe("connected");
    expect(second.connections.find((entry) => entry.id === "pg")?.lastSampleAt).toBe(now);
    // The previous successful capacity result is kept instead of being cleared.
    const capacity = await service.capacity({ connectionId: "pg" });
    expect(capacity.totalSizeBytes).toBe(3_000);
    expect(capacity.capturedAt).toBe(Date.parse("2026-01-10T12:00:00.000Z"));
    expect(second.latestSamples.pg?.values.total_size_bytes).toBe(3_000);
    // A denied slow-query source is retried at most once an hour.
    expect(slowCalls).toBe(1);
    // Replication is configured now, so the next probe waits 15 minutes.
    expect(replicationCalls).toBe(1);
    // History only stores the moments capacity was really captured.
    const capacitySeries = await service.series({
      connectionId: "pg",
      metric: "total_size_bytes",
      from: Date.parse("2026-01-10T11:59:00.000Z"),
      to: now + 60_000,
    });
    expect(capacitySeries.points.filter((point) => point.value !== null)).toHaveLength(1);

    now += 11 * 60_000;
    await service.sampleNow({ connectionId: "pg" });
    expect(replicationCalls).toBe(2);

    now += 3_600_000;
    await service.sampleNow({ connectionId: "pg" });
    expect(slowCalls).toBe(2);
    await service.close();
  });
});
