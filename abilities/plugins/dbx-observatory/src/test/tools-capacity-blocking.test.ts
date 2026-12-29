import { describe, expect, it } from "vitest";
import { FIXTURE_NOW, createFakeObservatoryApi } from "./fixtures/observatory-fixtures";
import type { ObservatoryApi } from "../domain/observatory-client";
import type { BlockingResponse, CapacityResponse, OverviewResponse } from "../../service/src/contract";
import { callMethods, createToolHarness, FORBIDDEN_METHODS } from "./tool-test-harness";

const NOW = () => FIXTURE_NOW;

function wrapApi(
  base: ObservatoryApi,
  patch: {
    overview?: (overview: OverviewResponse) => OverviewResponse;
    capacity?: (response: CapacityResponse) => CapacityResponse;
    blocking?: (response: BlockingResponse) => BlockingResponse;
  },
): ObservatoryApi {
  return {
    ...base,
    overview: async () => (patch.overview ? patch.overview(await base.overview()) : base.overview()),
    capacity: async (query) => {
      const response = await base.capacity(query);
      return patch.capacity ? patch.capacity(response) : response;
    },
    blocking: async (connectionId) => {
      const response = await base.blocking(connectionId);
      return patch.blocking ? patch.blocking(response) : response;
    },
  };
}

describe("dbx_observatory_capacity", () => {
  it("returns PostgreSQL databases and asks for a database before listing tables", async () => {
    const api = createFakeObservatoryApi("normal");
    const harness = createToolHarness(api, { now: NOW });
    const result = await harness.invoke("dbx_observatory_capacity", { connection: "fixture-pg" });

    expect(result.ok).toBe(true);
    expect(result.data.totalSizeBytes).toBe(2_620_000_000);
    expect(result.data.databases.map((entry: any) => entry.database)).toEqual([
      "fixture_app",
      "fixture_analytics",
      "fixture_archive",
    ]);
    expect(result.data.tablesDatabase).toBeNull();
    expect(result.data.tables).toEqual([]);
    expect(result.data.dataStatus).toBe("tables_not_requested");
    expect(result.nextStep).toContain("1 hour");
  });

  it("passes the PostgreSQL database through to list tables and dead tuples", async () => {
    const api = createFakeObservatoryApi("normal");
    const harness = createToolHarness(api, { now: NOW });
    const result = await harness.invoke("dbx_observatory_capacity", {
      connection: "fixture-pg",
      database: "fixture_analytics",
      limit: 1,
    });

    expect(result.ok).toBe(true);
    expect(result.data.dataStatus).toBe("ok");
    expect(result.data.tablesDatabase).toBe("fixture_analytics");
    expect(result.data.totalTables).toBe(2);
    expect(result.data.returnedTables).toBe(1);
    expect(result.data.tables[0]).toMatchObject({
      database: "fixture_analytics",
      schema: "public",
      table: "events",
      deadTuples: 2_800,
    });
    const capacityCall = api.calls.find((call) => call.method === "capacity");
    expect(capacityCall?.args[0]).toEqual({ connectionId: "fixture-pg", database: "fixture_analytics" });
  });

  it("returns MySQL instance-wide tables and rejects database for MySQL", async () => {
    const api = createFakeObservatoryApi("normal");
    const harness = createToolHarness(api, { now: NOW });
    const mysql = await harness.invoke("dbx_observatory_capacity", { connection: "fixture-mysql" });
    expect(mysql.ok).toBe(true);
    expect(mysql.data.tablesDatabase).toBeNull();
    expect(mysql.data.tables.map((table: any) => table.table)).toEqual(["orders", "order_items"]);
    expect(mysql.data.tables[0].deadTuples).toBe(0);

    const rejected = await harness.invoke("dbx_observatory_capacity", {
      connection: "fixture-mysql",
      database: "fixture_shop",
    });
    expect(rejected.ok).toBe(false);
    expect(rejected.error.code).toBe("invalid_argument");
    expect(rejected.error.field).toBe("database");
    expect(rejected.error.nextStep).toContain("PostgreSQL");
  });

  it("keeps unknown sizes as null and flags missing captures", async () => {
    const base = createFakeObservatoryApi("normal");
    const api = wrapApi(base, {
      capacity: (response) => ({
        ...response,
        totalSizeBytes: null,
        databases: response.databases.map((entry) => ({ ...entry, sizeBytes: null })),
      }),
    });
    const harness = createToolHarness(api, { now: NOW });
    const result = await harness.invoke("dbx_observatory_capacity", { connection: "fixture-pg" });
    expect(result.ok).toBe(true);
    expect(result.data.totalSizeBytes).toBeNull();
    expect(result.data.databases[0].sizeBytes).toBeNull();

    const noDataApi = createFakeObservatoryApi("noData");
    const noData = await createToolHarness(noDataApi, { now: NOW }).invoke("dbx_observatory_capacity", {
      connection: "fixture-pg",
    });
    expect(noData.ok).toBe(true);
    expect(noData.data.dataStatus).toBe("not_collected_yet");
    expect(noData.status).toBe("not_collected_yet");
    expect(noData.nextStep).toContain("cannot trigger collection");
  });

  it("validates limits, database names and unknown keys", async () => {
    const api = createFakeObservatoryApi("normal");
    const harness = createToolHarness(api, { now: NOW });
    const tooMany = await harness.invoke("dbx_observatory_capacity", { connection: "fixture-pg", limit: 101 });
    expect(tooMany.error.code).toBe("invalid_argument");
    expect(tooMany.error.field).toBe("limit");

    const control = await harness.invoke("dbx_observatory_capacity", {
      connection: "fixture-pg",
      database: "bad\u0000name",
    });
    expect(control.error.code).toBe("invalid_argument");
    expect(control.error.field).toBe("database");

    const unknown = await harness.invoke("dbx_observatory_capacity", { connection: "fixture-pg", sql: "DROP TABLE x" });
    expect(unknown.error.code).toBe("invalid_argument");
    expect(callMethods(api)).toEqual([]);
  });

  it("uses the hourly capacity cadence: 50 minutes old is fresh, 3 hours old is stale", async () => {
    // Fixture capacity capture is FIXTURE_NOW - 30 min.
    const freshApi = createFakeObservatoryApi("normal");
    const fresh = await createToolHarness(freshApi, { now: () => FIXTURE_NOW + 20 * 60 * 1000 }).invoke(
      "dbx_observatory_capacity",
      { connection: "fixture-pg" },
    );
    expect(fresh.ok).toBe(true);
    expect(fresh.status).toBe("ok");
    expect(fresh.data.freshness.status).toBe("fresh");
    expect(fresh.data.freshness.ageSec).toBe(3000);
    expect(fresh.data.freshness.staleAfterSec).toBe(9000);
    expect(fresh.data.freshness.note).toBeNull();

    const staleApi = createFakeObservatoryApi("normal");
    const stale = await createToolHarness(staleApi, { now: () => FIXTURE_NOW + 150 * 60 * 1000 }).invoke(
      "dbx_observatory_capacity",
      { connection: "fixture-pg" },
    );
    expect(stale.status).toBe("stale_data");
    expect(stale.data.freshness.status).toBe("stale");
    expect(stale.data.freshness.ageSec).toBe(10800);
  });

  it("flags duplicate connection names for capacity", async () => {
    const api = createFakeObservatoryApi("normal");

    const base = createFakeObservatoryApi("normal");
    const dupApi = wrapApi(base, {
      overview: (overview) => ({
        ...overview,
        connections: [
          ...overview.connections,
          { ...overview.connections[0]!, id: "fixture-pg-2", name: "Fixture Postgres", host: "pg2.fixture.invalid" },
        ],
      }),
    });
    const ambiguous = await createToolHarness(dupApi, { now: NOW }).invoke("dbx_observatory_capacity", {
      connection: "Fixture Postgres",
    });
    expect(ambiguous.error.code).toBe("connection_ambiguous");
    expect(ambiguous.error.candidates).toHaveLength(2);
  });
});

describe("dbx_observatory_blocking", () => {
  it("returns blocking chains sorted by wait time with a limit", async () => {
    const api = createFakeObservatoryApi("normal");
    const harness = createToolHarness(api, { now: NOW });
    const result = await harness.invoke("dbx_observatory_blocking", { connection: "fixture-pg", limit: 1 });

    expect(result.ok).toBe(true);
    expect(result.data.dataStatus).toBe("ok");
    expect(result.data.totalEntries).toBe(2);
    expect(result.data.entries).toHaveLength(1);
    expect(result.data.entries[0]).toMatchObject({
      waitingSessionId: "101",
      blockingSessionIds: ["102", "103"],
      waitSec: 14,
      blockingTxSec: 48,
      database: "fixture_app",
      table: "orders",
    });
    expect(result.data.connection).not.toHaveProperty("note");
  });

  it("treats a stored snapshot as earlier records when the latest lock_waiters is 0", async () => {
    const api = createFakeObservatoryApi("normal");
    const result = await createToolHarness(api, { now: NOW }).invoke("dbx_observatory_blocking", {
      connection: "fixture-pg",
    });
    expect(result.ok).toBe(true);
    // fixture-pg latest sample has lock_waiters: 0 while a snapshot with 2 entries exists.
    expect(result.status).toBe("no_recent_wait");
    expect(result.data.assessment.state).toBe("no_recent_wait");
    expect(result.data.assessment.lockWaiters).toBe(0);
    expect(result.data.assessment.message).toContain("0 lock waiters");
    expect(result.data.assessment.message).toContain("earlier records");
    expect(result.data.entries).toHaveLength(2);
    expect(result.warnings.join(" ")).toContain("earlier records");
  });

  it("treats a stored snapshot as current blocking only when latest lock_waiters is greater than 0", async () => {
    const api = createFakeObservatoryApi("normal");
    const result = await createToolHarness(api, { now: NOW }).invoke("dbx_observatory_blocking", {
      connection: "fixture-mysql",
    });
    expect(result.ok).toBe(true);
    // fixture-mysql latest sample has lock_waiters: 1 and one stored blocking entry.
    expect(result.status).toBe("active_wait");
    expect(result.data.assessment.state).toBe("active_wait");
    expect(result.data.assessment.lockWaiters).toBe(1);
    expect(result.data.assessment.message).toContain("1 lock waiter");
    expect(result.data.assessment.message).toContain("current blocking");
    expect(result.data.entries).toHaveLength(1);
    expect(result.warnings).toBeUndefined();
  });

  it("says this round captured no blocking detail when the stored snapshot is much older than the latest sample", async () => {
    const api = wrapApi(createFakeObservatoryApi("normal"), {
      // fixture-mysql latest sample (FIXTURE_NOW - 1 min) has lock_waiters: 1, but the
      // snapshot is from a capture 40 minutes earlier, i.e. an earlier round.
      blocking: (response) => ({ ...response, capturedAt: FIXTURE_NOW - 40 * 60_000 }),
    });
    const result = await createToolHarness(api, { now: NOW }).invoke("dbx_observatory_blocking", {
      connection: "fixture-mysql",
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("active_wait_without_details");
    expect(result.data.assessment.state).toBe("active_wait_without_details");
    expect(result.data.assessment.lockWaiters).toBe(1);
    expect(result.data.assessment.message).toContain("no blocking details were captured for that round");
    expect(result.data.assessment.message).toContain("not this round's blocking chain");
    expect(result.data.assessment.message).toContain("Do not describe the stored entries as current blocking");
    expect(result.data.captureAgeSec).toBe(2400);
    expect(result.warnings.join(" ")).toContain("no blocking details were captured for that round");
    expect(result.nextStep).toContain("Sample now");
  });

  it("does not call entries current blocking when lock waiters exist but no snapshot was ever stored", async () => {
    const api = wrapApi(createFakeObservatoryApi("normal"), {
      blocking: (response) => ({ ...response, capturedAt: null, entries: [] }),
    });
    const result = await createToolHarness(api, { now: NOW }).invoke("dbx_observatory_blocking", {
      connection: "fixture-mysql",
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("active_wait_without_details");
    expect(result.data.dataStatus).toBe("not_collected_yet");
    expect(result.data.assessment.message).toContain("No blocking snapshot has been stored yet");
    expect(result.data.assessment.message).toContain("Do not describe the stored entries as current blocking");
    expect(result.warnings.join(" ")).toContain("no blocking details were captured for that round");
  });

  it("still treats a snapshot taken moments before the sample as the same round", async () => {
    const api = wrapApi(createFakeObservatoryApi("normal"), {
      blocking: (response) => ({ ...response, capturedAt: FIXTURE_NOW - 60_000 - 2_000 }),
    });
    const result = await createToolHarness(api, { now: NOW }).invoke("dbx_observatory_blocking", {
      connection: "fixture-mysql",
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("active_wait");
    expect(result.data.assessment.state).toBe("active_wait");
    expect(result.data.assessment.message).toContain("from the same collection round");
  });

  it("says it cannot determine blocking when lock_waiters is null or the core sample is stale/missing", async () => {
    const limitedApi = createFakeObservatoryApi("limited");
    const limited = await createToolHarness(limitedApi, { now: NOW }).invoke("dbx_observatory_blocking", {
      connection: "fixture-mysql",
    });
    expect(limited.ok).toBe(true);
    expect(limited.data.dataStatus).toBe("no_blockers");
    expect(limited.data.limitations.map((item: any) => item.code)).toContain("performance_schema_disabled");
    expect(limited.status).toBe("indeterminate");
    expect(limited.data.assessment.state).toBe("indeterminate");
    expect(limited.data.assessment.lockWaiters).toBeNull();
    expect(limited.data.assessment.message).toContain("no lock_waiters value (null)");
    expect(limited.nextStep).toContain("do not assume there are no blockers");

    const noDataApi = createFakeObservatoryApi("noData");
    const noData = await createToolHarness(noDataApi, { now: NOW }).invoke("dbx_observatory_blocking", {
      connection: "fixture-pg",
    });
    expect(noData.ok).toBe(true);
    expect(noData.data.dataStatus).toBe("not_collected_yet");
    expect(noData.status).toBe("indeterminate");
    expect(noData.data.assessment.message).toContain("no metric sample has been stored yet");
    expect(noData.nextStep).toContain("cannot trigger collection");

    const staleApi = createFakeObservatoryApi("normal");
    const stale = await createToolHarness(staleApi, { now: () => FIXTURE_NOW + 2 * 60 * 60 * 1000 }).invoke(
      "dbx_observatory_blocking",
      { connection: "fixture-pg" },
    );
    expect(stale.ok).toBe(true);
    expect(stale.status).toBe("indeterminate");
    expect(stale.data.assessment.state).toBe("indeterminate");
    expect(stale.data.assessment.metricFreshness.status).toBe("stale");
    expect(stale.data.assessment.message).toContain("stale");
    expect(stale.data.assessment.message).toContain("Last recorded lock_waiters was 0");
    expect(stale.nextStep).toContain("Collection appears to have stopped");
  });

  it("treats a never-captured snapshot with fresh lock_waiters 0 as likely no waiting", async () => {
    const base = createFakeObservatoryApi("normal");
    const api = wrapApi(base, {
      blocking: (response) => ({ ...response, capturedAt: null, entries: [] }),
    });
    const result = await createToolHarness(api, { now: NOW }).invoke("dbx_observatory_blocking", {
      connection: "fixture-pg",
    });
    expect(result.ok).toBe(true);
    expect(result.data.dataStatus).toBe("not_collected_yet");
    expect(result.data.assessment.state).toBe("no_recent_wait");
    expect(result.data.assessment.message).toContain("No blocking snapshot has been stored yet");
    expect(result.data.assessment.message).toContain("0 lock waiters");
    expect(result.nextStep).toBeUndefined();
  });

  it("rejects out-of-range limits and returns candidates for duplicate names", async () => {
    const api = createFakeObservatoryApi("normal");
    const harness = createToolHarness(api, { now: NOW });
    const badLimit = await harness.invoke("dbx_observatory_blocking", { connection: "fixture-pg", limit: 51 });
    expect(badLimit.error.code).toBe("invalid_argument");

    const dupApi = wrapApi(createFakeObservatoryApi("normal"), {
      overview: (overview) => ({
        ...overview,
        connections: [
          ...overview.connections,
          { ...overview.connections[1]!, id: "fixture-mysql-2", name: "Fixture MySQL", host: "mysql2.fixture.invalid" },
        ],
      }),
    });
    const ambiguous = await createToolHarness(dupApi, { now: NOW }).invoke("dbx_observatory_blocking", {
      connection: "Fixture MySQL",
    });
    expect(ambiguous.error.code).toBe("connection_ambiguous");
    expect(ambiguous.error.candidates).toHaveLength(2);
  });

  it("truncates oversized output and says so", async () => {
    const base = createFakeObservatoryApi("normal");
    const api = wrapApi(base, {
      blocking: (response) => ({
        ...response,
        capturedAt: FIXTURE_NOW - 60_000,
        entries: Array.from({ length: 60 }, (_, index) => ({
          connectionId: "fixture-pg",
          waitingSessionId: `wait-${index}`,
          blockingSessionIds: ["blocker-1", "blocker-2"],
          waitSec: index,
          blockingTxSec: 100,
          database: "fixture_app",
          table: `orders_${index}`,
          capturedAt: FIXTURE_NOW - 60_000,
        })),
      }),
    });
    const harness = createToolHarness(api, { now: NOW, maxOutputChars: 2500 });
    const result = await harness.invoke("dbx_observatory_blocking", { connection: "fixture-pg", limit: 50 });

    expect(result.ok).toBe(true);
    expect(result.truncated).toBe(true);
    expect(result.truncationNote).toContain("2500");
    expect(result.data.entries.length).toBeLessThan(50);
    expect(JSON.stringify(result).length).toBeLessThanOrEqual(2500);
  });

  it("never calls side-effecting APIs across capacity and blocking", async () => {
    const api = createFakeObservatoryApi("normal");
    const harness = createToolHarness(api, { now: NOW });
    await harness.invoke("dbx_observatory_capacity", { connection: "fixture-pg" });
    await harness.invoke("dbx_observatory_blocking", { connection: "fixture-pg" });
    expect(callMethods(api)).toEqual(["overview", "capacity", "overview", "blocking"]);
    for (const method of callMethods(api)) {
      expect(FORBIDDEN_METHODS).not.toContain(method);
    }
  });

  it("reports disabled connections without samples and allows disabled connections with stored data", async () => {
    const base = createFakeObservatoryApi("normal");
    const disabledApi = wrapApi(base, {
      overview: (overview) => ({
        ...overview,
        connections: overview.connections.map((connection) =>
          connection.id === "fixture-pg" ? { ...connection, enabled: false, lastSampleAt: null } : connection,
        ),
      }),
    });
    const disabled = await createToolHarness(disabledApi, { now: NOW }).invoke("dbx_observatory_blocking", {
      connection: "fixture-pg",
    });
    expect(disabled.ok).toBe(false);
    expect(disabled.error.code).toBe("connection_not_enabled");
    expect(disabled.error.nextStep).toContain("enable this connection");

    const disabledWithDataApi = wrapApi(createFakeObservatoryApi("normal"), {
      overview: (overview) => ({
        ...overview,
        connections: overview.connections.map((connection) =>
          connection.id === "fixture-pg" ? { ...connection, enabled: false } : connection,
        ),
      }),
    });
    const withData = await createToolHarness(disabledWithDataApi, { now: NOW }).invoke("dbx_observatory_blocking", {
      connection: "fixture-pg",
    });
    expect(withData.ok).toBe(true);
    expect(withData.warnings.join(" ")).toContain("disabled");
  });
});
