import { describe, expect, it } from "vitest";
import { FIXTURE_NOW, createFakeObservatoryApi } from "./fixtures/observatory-fixtures";
import type { ObservatoryApi } from "../domain/observatory-client";
import type { OverviewResponse, SeriesQuery, SeriesResponse } from "../../service/src/contract";
import { callMethods, createToolHarness, FORBIDDEN_METHODS } from "./tool-test-harness";

const NOW = () => FIXTURE_NOW;
const HOUR = 60 * 60 * 1000;

function wrapApi(
  base: ObservatoryApi,
  patch: {
    overview?: (overview: OverviewResponse) => OverviewResponse;
    series?: (response: SeriesResponse, query: SeriesQuery) => SeriesResponse;
  },
): ObservatoryApi {
  return {
    ...base,
    overview: async () => (patch.overview ? patch.overview(await base.overview()) : base.overview()),
    series: async (query) => {
      const response = await base.series(query);
      return patch.series ? patch.series(response, query) : response;
    },
  };
}

describe("dbx_observatory_series", () => {
  it("returns summary statistics and bounded points for several metrics", async () => {
    const api = createFakeObservatoryApi("normal");
    const harness = createToolHarness(api, { now: NOW });
    const result = await harness.invoke("dbx_observatory_series", {
      connection: "fixture-pg",
      metrics: ["qps", "response_ms"],
      from: FIXTURE_NOW - HOUR,
      to: FIXTURE_NOW,
      stepSec: 300,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("ok");
    expect(result.data.connection.id).toBe("fixture-pg");
    expect(result.data.connection).not.toHaveProperty("note");
    expect(result.data.series).toHaveLength(2);
    const qps = result.data.series[0];
    expect(qps.metric).toBe("qps");
    expect(qps.summary.latest).toEqual({ timestamp: FIXTURE_NOW - HOUR + 600_000, value: 14 });
    expect(qps.summary.min).toBe(10);
    expect(qps.summary.max).toBe(14);
    expect(qps.summary.average).toBe(12);
    expect(qps.summary.change.absolute).toBe(4);
    expect(qps.summary.change.percent).toBe(40);
    expect(qps.gaps).toEqual([]);
    expect(qps.sampled).toBe(false);
    expect(qps.points).toHaveLength(3);
    expect(result.data.range).toEqual({ from: FIXTURE_NOW - HOUR, to: FIXTURE_NOW, spanSec: 3600 });
    expect(callMethods(api)).toEqual(["overview", "series", "series"]);
  });

  it("flags gaps and null points without treating null as zero", async () => {
    const api = createFakeObservatoryApi("seriesWithGaps");
    const harness = createToolHarness(api, { now: NOW });
    const result = await harness.invoke("dbx_observatory_series", {
      connection: "fixture-pg",
      metrics: ["qps"],
      from: FIXTURE_NOW - HOUR,
      to: FIXTURE_NOW,
      stepSec: 300,
    });

    expect(result.ok).toBe(true);
    const qps = result.data.series[0];
    expect(qps.summary.nullCount).toBe(1);
    expect(qps.summary.nonNullCount).toBe(4);
    expect(qps.summary.min).toBe(10);
    expect(qps.summary.max).toBe(15);
    expect(qps.summary.average).toBe(12.75);
    expect(qps.summary.latest).toEqual({ timestamp: FIXTURE_NOW - HOUR + 2_100_000, value: 14 });
    expect(qps.summary.lastPoint.value).toBe(14);
    expect(qps.hasGaps).toBe(true);
    expect(qps.gaps).toEqual([{ from: FIXTURE_NOW - HOUR + 900_000, to: FIXTURE_NOW - HOUR + 1_800_000, durationSec: 900 }]);
    expect(result.warnings.join(" ")).toContain("gap");
  });

  it("returns null summary values and all_null status when every point is null", async () => {
    const base = createFakeObservatoryApi("normal");
    const api = wrapApi(base, {
      series: (response, query) => ({
        ...response,
        points: [
          { timestamp: query.from, value: null },
          { timestamp: query.from + 300_000, value: null },
        ],
      }),
    });
    const harness = createToolHarness(api, { now: NOW });
    const result = await harness.invoke("dbx_observatory_series", {
      connection: "fixture-pg",
      metrics: ["qps"],
      from: FIXTURE_NOW - HOUR,
      to: FIXTURE_NOW,
    });

    expect(result.ok).toBe(true);
    const qps = result.data.series[0];
    expect(qps.dataStatus).toBe("all_null");
    expect(qps.summary.latest).toBeNull();
    expect(qps.summary.min).toBeNull();
    expect(qps.summary.max).toBeNull();
    expect(qps.summary.average).toBeNull();
    expect(qps.summary.change).toBeNull();
    expect(qps.missingReason).toContain("null");
    expect(result.warnings.join(" ")).toContain("not zero");
  });

  it("attaches limitations that explain missing metrics", async () => {
    const api = createFakeObservatoryApi("limited");
    const harness = createToolHarness(api, { now: NOW });
    const result = await harness.invoke("dbx_observatory_series", {
      connection: "fixture-mysql",
      metrics: ["qps", "tps"],
      from: FIXTURE_NOW - HOUR,
      to: FIXTURE_NOW,
    });
    expect(result.ok).toBe(true);
    const codes = result.data.limitations.map((item: any) => item.code);
    expect(codes).toEqual(expect.arrayContaining(["performance_schema_disabled", "tps_explicit_transactions_only"]));
    const tps = result.data.series.find((entry: any) => entry.metric === "tps");
    expect(tps.relatedLimitations.map((item: any) => item.code)).toContain("tps_explicit_transactions_only");
  });

  it("notes that MySQL TPS only counts explicit commits", async () => {
    const api = createFakeObservatoryApi("normal");
    const harness = createToolHarness(api, { now: NOW });
    const result = await harness.invoke("dbx_observatory_series", {
      connection: "fixture-mysql",
      metrics: ["tps"],
      from: FIXTURE_NOW - HOUR,
      to: FIXTURE_NOW,
    });
    expect(result.ok).toBe(true);
    expect(result.warnings.join(" ")).toContain("explicit commits");
  });

  it("does not mark core metrics stale when the user configures a 60 minute interval", async () => {
    const base = createFakeObservatoryApi("normal");
    const api = wrapApi(base, {
      overview: (overview) => ({
        ...overview,
        sampling: { ...overview.sampling, intervalSec: 3600 },
      }),
    });
    // Last sample is 1 min before FIXTURE_NOW; at +50 min it is 51 min old (3060s), under 2.5 * 3600s.
    const result = await createToolHarness(api, { now: () => FIXTURE_NOW + 50 * 60 * 1000 }).invoke(
      "dbx_observatory_series",
      { connection: "fixture-pg", metrics: ["qps"], from: FIXTURE_NOW - HOUR, to: FIXTURE_NOW },
    );
    expect(result.ok).toBe(true);
    expect(result.status).toBe("ok");
    expect(result.data.freshness.status).toBe("fresh");
    expect(result.data.freshness.ageSec).toBe(3060);
    expect(result.data.freshness.staleAfterSec).toBe(9000);
    expect(result.warnings ?? []).not.toEqual(expect.arrayContaining([expect.stringContaining("stale")]));
  });

  it("marks stale data explicitly when the last sample is old", async () => {
    const api = createFakeObservatoryApi("normal");
    const harness = createToolHarness(api, { now: () => FIXTURE_NOW + 2 * HOUR });
    const result = await harness.invoke("dbx_observatory_series", {
      connection: "fixture-pg",
      metrics: ["qps"],
      from: FIXTURE_NOW - HOUR,
      to: FIXTURE_NOW,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("stale_data");
    expect(result.data.freshness.status).toBe("stale");
    expect(result.data.series[0].stale).toBe(true);
    expect(result.warnings.join(" ")).toContain("stale");
    expect(result.nextStep).toContain("Collection appears to have stopped");
  });

  it("returns no_data with a next step when no samples exist (noData scenario)", async () => {
    const api = createFakeObservatoryApi("noData");
    const harness = createToolHarness(api, { now: NOW });
    const result = await harness.invoke("dbx_observatory_series", {
      connection: "fixture-pg",
      metrics: ["qps"],
      from: FIXTURE_NOW - HOUR,
      to: FIXTURE_NOW,
    });
    expect(result.ok).toBe(true);
    expect(result.status).toBe("no_data");
    expect(result.data.series[0].dataStatus).toBe("no_points");
    expect(result.data.series[0].gaps).toHaveLength(1);
    expect(result.nextStep).toContain("cannot trigger collection");
  });

  it("returns candidates for duplicate connection names and does not query series", async () => {
    const base = createFakeObservatoryApi("normal");
    const api = wrapApi(base, {
      overview: (overview) => ({
        ...overview,
        connections: [
          ...overview.connections,
          {
            ...overview.connections[1]!,
            id: "fixture-mysql-2",
            name: "Fixture Postgres",
            host: "mysql2.fixture.invalid",
          },
        ],
      }),
    });
    const harness = createToolHarness(api, { now: NOW });
    const result = await harness.invoke("dbx_observatory_series", {
      connection: "Fixture Postgres",
      metrics: ["qps"],
    });
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("connection_ambiguous");
    expect(result.error.candidates).toHaveLength(2);
    expect(callMethods(base)).toEqual(["overview"]);
  });

  it("resolves by exact id even when the name matches another connection", async () => {
    const api = createFakeObservatoryApi("normal");
    const harness = createToolHarness(api, { now: NOW });
    const result = await harness.invoke("dbx_observatory_series", {
      connection: "fixture-mysql",
      metrics: ["qps"],
      from: FIXTURE_NOW - HOUR,
      to: FIXTURE_NOW,
    });
    expect(result.ok).toBe(true);
    expect(result.data.connection.id).toBe("fixture-mysql");
  });

  it("reports dbx-mcp missing, unknown connections and unsupported engines with next steps", async () => {
    const missingApi = createFakeObservatoryApi("dbxMcpMissing");
    const missing = await createToolHarness(missingApi, { now: NOW }).invoke("dbx_observatory_series", {
      connection: "fixture-pg",
      metrics: ["qps"],
    });
    expect(missing.ok).toBe(false);
    expect(missing.error.code).toBe("dbx_mcp_missing");
    expect(missing.error.nextStep).toContain("install DBX");

    const normalApi = createFakeObservatoryApi("normal");
    const harness = createToolHarness(normalApi, { now: NOW });
    const notFound = await harness.invoke("dbx_observatory_series", { connection: "nope", metrics: ["qps"] });
    expect(notFound.error.code).toBe("connection_not_found");
    expect(notFound.error.availableConnections).toHaveLength(3);

    const unsupported = await harness.invoke("dbx_observatory_series", { connection: "Fixture Redis", metrics: ["qps"] });
    expect(unsupported.error.code).toBe("connection_unsupported");
    expect(unsupported.error.nextStep).toContain("PostgreSQL, MySQL and MariaDB");
  });

  it("rejects out-of-range and invalid parameters with stable errors", async () => {
    const api = createFakeObservatoryApi("normal");
    const harness = createToolHarness(api, { now: NOW });
    const base = { connection: "fixture-pg", metrics: ["qps"], from: FIXTURE_NOW - HOUR, to: FIXTURE_NOW };

    const tooMany = await harness.invoke("dbx_observatory_series", {
      ...base,
      metrics: ["qps", "tps", "response_ms", "uptime_sec", "lock_waiters"],
    });
    expect(tooMany.error.code).toBe("invalid_argument");
    expect(tooMany.error.field).toBe("metrics");

    const unknownMetric = await harness.invoke("dbx_observatory_series", { ...base, metrics: ["drop_tables"] });
    expect(unknownMetric.error.code).toBe("invalid_argument");
    expect(unknownMetric.error.allowedValues).toContain("qps");

    const duplicate = await harness.invoke("dbx_observatory_series", { ...base, metrics: ["qps", "qps"] });
    expect(duplicate.error.code).toBe("invalid_argument");

    const tooWide = await harness.invoke("dbx_observatory_series", {
      ...base,
      from: FIXTURE_NOW - 40 * 24 * HOUR,
      to: FIXTURE_NOW,
    });
    expect(tooWide.error.code).toBe("invalid_argument");
    expect(tooWide.error.field).toBe("from");

    const tooNarrow = await harness.invoke("dbx_observatory_series", {
      ...base,
      from: FIXTURE_NOW - 10_000,
      to: FIXTURE_NOW,
    });
    expect(tooNarrow.error.code).toBe("invalid_argument");

    const future = await harness.invoke("dbx_observatory_series", {
      ...base,
      from: FIXTURE_NOW,
      to: FIXTURE_NOW + HOUR,
    });
    expect(future.error.code).toBe("invalid_argument");
    expect(future.error.field).toBe("to");

    const tooOld = await harness.invoke("dbx_observatory_series", {
      ...base,
      from: FIXTURE_NOW - 400 * 24 * HOUR,
      to: FIXTURE_NOW,
    });
    expect(tooOld.error.code).toBe("invalid_argument");

    const badStep = await harness.invoke("dbx_observatory_series", { ...base, stepSec: 5 });
    expect(badStep.error.code).toBe("invalid_argument");
    expect(badStep.error.field).toBe("stepSec");

    const badDate = await harness.invoke("dbx_observatory_series", { ...base, from: "not-a-date" });
    expect(badDate.error.code).toBe("invalid_argument");

    expect(callMethods(api)).toEqual([]);
  });

  it("downsamples long series and never calls side-effecting APIs", async () => {
    const base = createFakeObservatoryApi("normal");
    const api = wrapApi(base, {
      series: (response, query) => ({
        ...response,
        stepSec: 60,
        points: Array.from({ length: 500 }, (_, index) => ({
          timestamp: query.from + index * 60_000,
          value: index,
        })),
      }),
    });
    const harness = createToolHarness(api, { now: NOW });
    const result = await harness.invoke("dbx_observatory_series", {
      connection: "fixture-pg",
      metrics: ["qps"],
      from: FIXTURE_NOW - HOUR,
      to: FIXTURE_NOW,
    });

    expect(result.ok).toBe(true);
    const qps = result.data.series[0];
    expect(qps.sampled).toBe(true);
    expect(qps.originalPointCount).toBe(500);
    expect(qps.points.length).toBeLessThanOrEqual(60);
    expect(qps.summary.pointCount).toBe(500);
    expect(qps.summary.max).toBe(499);
    for (const method of callMethods(base)) {
      expect(FORBIDDEN_METHODS).not.toContain(method);
    }
  });
});
