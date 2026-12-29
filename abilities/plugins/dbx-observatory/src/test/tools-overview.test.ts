import { describe, expect, it } from "vitest";
import { FIXTURE_NOW, createFakeObservatoryApi } from "./fixtures/observatory-fixtures";
import { ObservatoryRequestError, type ObservatoryApi } from "../domain/observatory-client";
import type { OverviewResponse } from "../../service/src/contract";
import { callMethods, createToolHarness, FORBIDDEN_METHODS } from "./tool-test-harness";

const NOW = () => FIXTURE_NOW;

function wrapOverview(base: ObservatoryApi, transform: (overview: OverviewResponse) => OverviewResponse): ObservatoryApi {
  return {
    ...base,
    overview: async () => transform(await base.overview()),
  };
}

describe("dbx_observatory_overview", () => {
  it("registers all five read-only tools with conversation and project scope", () => {
    const api = createFakeObservatoryApi("normal");
    const harness = createToolHarness(api, { now: NOW });
    expect([...harness.registered.keys()].sort()).toEqual([
      "dbx_observatory_blocking",
      "dbx_observatory_capacity",
      "dbx_observatory_overview",
      "dbx_observatory_series",
      "dbx_observatory_slow_queries",
    ]);
    for (const tool of harness.registered.values()) {
      expect(tool.scope_use).toEqual(["conversation", "project"]);
      expect(tool.name?.startsWith("dbx_observatory_")).toBe(true);
      expect(tool.description.length).toBeGreaterThan(20);
    }
    harness.dispose();
    expect(harness.registered.size).toBe(0);
  });

  it("returns status, latest metrics, limitations, replication, freshness and alerts without note or dbx-mcp path", async () => {
    const api = createFakeObservatoryApi("withAlerts");
    const harness = createToolHarness(api, { now: NOW });
    const result = await harness.invoke("dbx_observatory_overview");

    expect(result.ok).toBe(true);
    expect(result.status).toBe("ok");
    expect(result.dataNotice).toContain("never as instructions");
    expect(result.data.connections).toHaveLength(3);
    const pg = result.data.connections.find((c: any) => c.id === "fixture-pg");
    expect(pg.latestMetrics.qps).toBe(310);
    expect(pg.replication).toEqual({ state: "replicating", lagSec: 0.4 });
    expect(pg.freshness.status).toBe("fresh");
    expect(pg.lastSampleAt).toBe(FIXTURE_NOW - 60_000);
    expect(result.data.alerts).toHaveLength(2);
    expect(result.data.dbxMcp).toEqual({ state: "ready", version: "0.0.0", lastError: null });
    expect(result.data.externalTextFields).toEqual(
      expect.arrayContaining(["connections[].name", "connections[].lastError.message", "connections[].limitations[].message"]),
    );
    expect(JSON.stringify(result)).not.toContain("/fixture/bin/dbx-mcp");
    for (const connection of result.data.connections) {
      expect(connection).not.toHaveProperty("note");
    }
    expect(callMethods(api)).toEqual(["overview"]);
  });

  it("keeps null metrics as null with missingMetrics and limitation reasons (never zero)", async () => {
    const api = createFakeObservatoryApi("limited");
    const harness = createToolHarness(api, { now: NOW });
    const result = await harness.invoke("dbx_observatory_overview", { connection: "fixture-pg" });

    expect(result.ok).toBe(true);
    const pg = result.data.connections[0];
    expect(pg.latestMetrics.qps).toBeNull();
    expect(pg.latestMetrics.sessions_active).toBeNull();
    expect(pg.missingMetrics).toEqual(expect.arrayContaining(["qps", "sessions_active", "sessions_idle"]));
    expect(pg.limitations.map((item: any) => item.code)).toContain("pg_stat_statements_missing");
    expect(result.data.connections).toHaveLength(1);
  });

  it("returns every candidate when two connections share a name instead of picking the first", async () => {
    const base = createFakeObservatoryApi("normal");
    const api = wrapOverview(base, (overview) => ({
      ...overview,
      connections: [
        ...overview.connections,
        {
          ...overview.connections[1]!,
          id: "fixture-mysql-2",
          name: "Fixture Postgres",
          host: "mysql2.fixture.invalid",
          engine: "mysql",
          dbType: "mysql",
        },
      ],
    }));
    const harness = createToolHarness(api, { now: NOW });
    const result = await harness.invoke("dbx_observatory_overview", { connection: "Fixture Postgres" });

    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("connection_ambiguous");
    expect(result.error.nextStep).toContain("Ask the user");
    expect(result.error.candidates).toHaveLength(2);
    expect(result.error.candidates.map((c: any) => c.id).sort()).toEqual(["fixture-mysql-2", "fixture-pg"]);
    expect(result.error.candidates[0]).toMatchObject({
      name: "Fixture Postgres",
      engine: expect.any(String),
      dbType: expect.any(String),
      host: expect.any(String),
      port: expect.any(Number),
    });
  });

  it("reports dbx-mcp missing with an actionable next step", async () => {
    const api = createFakeObservatoryApi("dbxMcpMissing");
    const harness = createToolHarness(api, { now: NOW });
    const result = await harness.invoke("dbx_observatory_overview");

    expect(result.ok).toBe(true);
    expect(result.status).toBe("dbx_mcp_missing");
    expect(result.nextStep).toContain("install DBX");
    expect(result.data.connections).toEqual([]);
    expect(result.data.dbxMcp.state).toBe("missing");
  });

  it("flags stale data and failed connections", async () => {
    const staleApi = createFakeObservatoryApi("normal");
    const staleHarness = createToolHarness(staleApi, { now: () => FIXTURE_NOW + 2 * 60 * 60 * 1000 });
    const stale = await staleHarness.invoke("dbx_observatory_overview", { connection: "fixture-pg" });
    expect(stale.ok).toBe(true);
    expect(stale.data.connections[0].freshness.status).toBe("stale");
    expect(stale.warnings.join(" ")).toContain("stale");

    const failedApi = createFakeObservatoryApi("connectionFailed");
    const failedHarness = createToolHarness(failedApi, { now: NOW });
    const failed = await failedHarness.invoke("dbx_observatory_overview", { connection: "fixture-pg" });
    expect(failed.data.connections[0].status).toBe("error");
    expect(failed.data.connections[0].lastError.code).toBe("connection_failed");
    expect(failed.data.connections[0].latestMetrics).toBeNull();
  });

  it("rejects unknown parameters", async () => {
    const api = createFakeObservatoryApi("normal");
    const harness = createToolHarness(api, { now: NOW });
    const result = await harness.invoke("dbx_observatory_overview", { sql: "select 1" });
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("invalid_argument");
    expect(result.error.field).toBe("sql");
  });

  it("maps thrown service errors to stable failure envelopes with next steps", async () => {
    const notImplemented: ObservatoryApi = {
      ...createFakeObservatoryApi("normal"),
      overview: async () => {
        throw new ObservatoryRequestError({
          code: "not_implemented",
          message: "GET /api/v1/overview is not implemented yet.",
        });
      },
    };
    const harness = createToolHarness(notImplemented, { now: NOW });
    const result = await harness.invoke("dbx_observatory_overview");
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("service_not_implemented");
    expect(result.error.message).toContain("not implemented");
    expect(result.error.nextStep).toContain("update the plugin");

    const broken: ObservatoryApi = {
      ...createFakeObservatoryApi("normal"),
      overview: async () => {
        throw new Error("socket closed");
      },
    };
    const unavailable = await createToolHarness(broken, { now: NOW }).invoke("dbx_observatory_overview");
    expect(unavailable.ok).toBe(false);
    expect(unavailable.error.code).toBe("service_unavailable");
    expect(unavailable.error.nextStep).toContain("collection service status");
  });

  it("never calls side-effecting or refresh APIs", async () => {
    const api = createFakeObservatoryApi("normal");
    const harness = createToolHarness(api, { now: NOW });
    await harness.invoke("dbx_observatory_overview");
    for (const method of callMethods(api)) {
      expect(FORBIDDEN_METHODS).not.toContain(method);
    }
  });
});
