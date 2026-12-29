import type { PluginContext, PluginServiceRequest } from "@vetta-org/plugin-sdk";
import { describe, expect, it } from "vitest";
import { ObservatoryServiceClient } from "../domain/observatory-client";
import {
  FIXTURE_NOW,
  FIXTURE_SCENARIOS,
  createFakeObservatoryApi,
  type FixtureScenario,
} from "./fixtures/observatory-fixtures";

function createServices(responder?: (request: PluginServiceRequest) => unknown) {
  const requests: PluginServiceRequest[] = [];
  const services = {
    getStatus: async () => ({
      serviceId: "dbx",
      phase: "ready",
      version: "0.1.0",
      installed: true,
      recentOutput: "",
    }),
    onStatusChange: () => ({ dispose: () => undefined }),
    request: async (_serviceId: string, request: PluginServiceRequest) => {
      requests.push(request);
      return { ok: true, status: 200, statusText: "", headers: {}, body: responder ? responder(request) : {} };
    },
  } as unknown as PluginContext["services"];
  return { services, requests };
}

describe("ObservatoryServiceClient routes", () => {
  it("encodes query parameters and bodies for every ObservatoryApi method", async () => {
    const { services, requests } = createServices();
    const client = new ObservatoryServiceClient(services, "file:///plugin/dist/assets/index.js");

    await client.connections();
    expect(requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v1/connections", credentialId: "access" });

    await client.connections(true);
    expect(requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v1/connections?refresh=1" });

    await client.overview();
    expect(requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v1/overview", credentialId: "access" });

    await client.series({
      connectionId: "fixture pg/x",
      metric: "qps",
      from: 1_000,
      to: 2_000,
      stepSec: 60,
    });
    expect(requests.at(-1)?.path).toBe(
      "/api/v1/series?connectionId=fixture+pg%2Fx&metric=qps&from=1000&to=2000&stepSec=60",
    );

    await client.series({ connectionId: "fixture-pg", metric: "response_ms", from: 10, to: 20 });
    expect(requests.at(-1)?.path).toBe(
      "/api/v1/series?connectionId=fixture-pg&metric=response_ms&from=10&to=20",
    );

    await client.slowQueries("fixture-pg");
    expect(requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v1/slow-queries?connectionId=fixture-pg" });

    await client.capacity({ connectionId: "fixture-pg" });
    expect(requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v1/capacity?connectionId=fixture-pg" });

    await client.capacity({ connectionId: "fixture-pg", database: "fixture analytics/x" });
    expect(requests.at(-1)).toMatchObject({
      method: "GET",
      path: "/api/v1/capacity?connectionId=fixture-pg&database=fixture+analytics%2Fx",
    });

    await client.blocking("fixture pg");
    expect(requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v1/blocking?connectionId=fixture+pg" });

    await client.alerts();
    expect(requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v1/alerts" });

    await client.getSettings();
    expect(requests.at(-1)).toMatchObject({ method: "GET", path: "/api/v1/settings" });

    const update = { connections: { "fixture-pg": { enabled: false } } };
    await client.updateSettings(update);
    expect(requests.at(-1)).toMatchObject({ method: "PUT", path: "/api/v1/settings", body: update });

    await client.sampleNow({ connectionId: "fixture-pg" });
    expect(requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/api/v1/sample",
      body: { connectionId: "fixture-pg" },
    });

    await client.sampleNow();
    expect(requests.at(-1)).toMatchObject({ method: "POST", path: "/api/v1/sample", body: {} });
  });
});

describe("observatory fixtures", () => {
  it("implements every scenario through ObservatoryApi", async () => {
    const expectations: Record<FixtureScenario, (api: ReturnType<typeof createFakeObservatoryApi>) => Promise<void>> = {
      normal: async (api) => {
        const overview = await api.overview();
        expect(overview.connections).toHaveLength(3);
        expect(overview.alerts).toEqual([]);
        expect(overview.dbxMcp.state).toBe("ready");
        expect(overview.latestSamples["fixture-pg"]?.values.qps).toBe(310);
        expect(overview.connections[0]?.serverVersion).toBe("16.10");
        expect(overview.replication["fixture-pg"]).toEqual({ state: "replicating", lagSec: 0.4 });
      },
      withAlerts: async (api) => {
        const overview = await api.overview();
        expect(overview.alerts.map((alert) => alert.rule)).toEqual(["connections_high", "slow_response"]);
        expect(overview.alerts.every((alert) => alert.connectionId === "fixture-pg")).toBe(true);
        expect(overview.alerts.every((alert) => alert.connectionId !== "fixture-mysql")).toBe(true);
        expect(overview.latestSamples["fixture-pg"]?.values.connections_used).toBe(92);
        expect(overview.latestSamples["fixture-pg"]?.values.response_ms).toBe(4_200);
        expect((await api.alerts()).alerts).toHaveLength(2);
      },
      limited: async (api) => {
        const overview = await api.overview();
        expect(overview.limitations["fixture-pg"]?.[0]?.code).toBe("pg_stat_statements_missing");
        expect(overview.latestSamples["fixture-pg"]?.values.qps).toBeNull();
        expect((await api.slowQueries("fixture-mysql")).limitations.map((item) => item.code)).toEqual([
          "performance_schema_disabled",
          "session_tx_details_unavailable",
          "tps_explicit_transactions_only",
        ]);
        expect(overview.limitations["fixture-pg"]?.map((item) => item.code)).toEqual([
          "pg_stat_statements_missing",
          "database_size_restricted",
        ]);
      },
      connectionFailed: async (api) => {
        const overview = await api.overview();
        const failed = overview.connections.find((connection) => connection.id === "fixture-pg");
        expect(failed?.status).toBe("error");
        expect(failed?.lastError?.code).toBe("connection_failed");
        expect(overview.latestSamples["fixture-pg"]).toBeNull();
      },
      dbxMcpMissing: async (api) => {
        const overview = await api.overview();
        expect(overview.connections).toEqual([]);
        expect(overview.dbxMcp.state).toBe("missing");
        expect(overview.dbxMcp.lastError?.code).toBe("dbx_mcp_missing");
        expect((await api.capacity({ connectionId: "fixture-pg" })).capturedAt).toBeNull();
      },
      dbxMcpNotStarted: async (api) => {
        const overview = await api.overview();
        expect(overview.dbxMcp.state).toBe("not_started");
        expect(overview.dbxMcp.lastError).toBeNull();
        expect(overview.connections).toEqual([]);
        expect(overview.latestSamples).toEqual({});
        expect((await api.slowQueries("fixture-pg")).capturedAt).toBeNull();
      },
      noData: async (api) => {
        const overview = await api.overview();
        expect(overview.latestSamples["fixture-pg"]).toBeNull();
        expect(overview.sampling.lastRoundAt).toBeNull();
        expect((await api.slowQueries("fixture-pg")).capturedAt).toBeNull();
        expect((await api.blocking("fixture-pg")).capturedAt).toBeNull();
      },
      seriesWithGaps: async (api) => {
        const series = await api.series({
          connectionId: "fixture-pg",
          metric: "qps",
          from: FIXTURE_NOW - 3_600_000,
          to: FIXTURE_NOW,
          stepSec: 300,
        });
        expect(series.gaps).toHaveLength(1);
        expect(series.points.some((point) => point.value === null)).toBe(true);
      },
    };
    for (const scenario of FIXTURE_SCENARIOS) {
      const api = createFakeObservatoryApi(scenario);
      await expectations[scenario](api);
      expect(api.scenario).toBe(scenario);
      expect(api.calls.length).toBeGreaterThan(0);
    }
  });

  it("models PostgreSQL multi-database capacity and per-database table switching", async () => {
    const api = createFakeObservatoryApi("normal");

    const pgOverview = await api.capacity({ connectionId: "fixture-pg" });
    expect(pgOverview.databases.map((entry) => entry.database)).toEqual([
      "fixture_app",
      "fixture_analytics",
      "fixture_archive",
    ]);
    expect(pgOverview.totalSizeBytes).toBe(2_620_000_000);
    expect(pgOverview.tablesDatabase).toBeNull();
    expect(pgOverview.tables).toEqual([]);

    const analytics = await api.capacity({ connectionId: "fixture-pg", database: "fixture_analytics" });
    expect(analytics.tablesDatabase).toBe("fixture_analytics");
    expect(analytics.tables.map((entry) => entry.table)).toEqual(["events", "daily_rollups"]);
    expect(analytics.tables.every((entry) => entry.database === "fixture_analytics")).toBe(true);

    const mysql = await api.capacity({ connectionId: "fixture-mysql" });
    expect(mysql.tablesDatabase).toBeNull();
    expect(mysql.totalSizeBytes).toBe(620_000_000);
    expect(mysql.tables).toHaveLength(2);

    const slow = await api.slowQueries("fixture-pg");
    expect(slow.entries.map((entry) => entry.database)).toEqual(["fixture_app", "fixture_analytics"]);
  });

  it("merges settings updates by connection id and records calls", async () => {
    const api = createFakeObservatoryApi("normal");
    const before = await api.getSettings();
    expect(before.settings.connections["fixture-pg"]?.environment).toBe("production");
    const updated = await api.updateSettings({
      sampleIntervalSec: 600,
      connections: { "fixture-pg": { enabled: false }, "fixture-new": { enabled: true, environment: "development" } },
    });
    expect(updated.settings.sampleIntervalSec).toBe(600);
    expect(updated.settings.connections["fixture-pg"]).toEqual({ enabled: false, environment: "production" });
    expect(updated.settings.connections["fixture-mysql"]).toEqual({ enabled: true, environment: "development" });
    expect(updated.settings.connections["fixture-new"]).toEqual({ enabled: true, environment: "development" });
    expect(updated.estimatedDailyCalls).toBeLessThan(before.estimatedDailyCalls);
    await api.sampleNow({ connectionId: "fixture-mysql" });
    expect(api.calls.map((call) => call.method)).toEqual(["getSettings", "updateSettings", "sampleNow"]);
  });
});
