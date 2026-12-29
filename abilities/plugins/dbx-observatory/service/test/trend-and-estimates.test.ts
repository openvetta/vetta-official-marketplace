import { describe, expect, it } from "vitest";
import { emptyMetricValues, type MetricValues } from "../src/contract";
import { buildSeriesResponse, computeGaps } from "../src/trend";
import { requiredCount as alertRequiredCount } from "../src/alerts";
import { estimateDailyCalls } from "../src/estimated-calls";

function sample(timestamp: number, intervalSec: number, qps: number | null = 10) {
  return {
    timestamp,
    intervalSec,
    values: { ...emptyMetricValues(), qps } as MetricValues,
  };
}

describe("trend bucketing and gaps", () => {
  it("buckets samples with the metric average and caps at about 600 points", () => {
    const from = 0;
    const to = 1_000_000_000;
    const response = buildSeriesResponse(
      { connectionId: "fixture-pg", metric: "qps", from, to, stepSec: 1 },
      [sample(500, 300, 10), sample(501, 300, 20)],
    );
    expect(response.points.length).toBeLessThanOrEqual(600);
    expect(response.stepSec).toBeGreaterThan(1);
    expect(response.points[0]?.value).toBe(15);
  });

  it("does not misread old sparse samples as a gap after the interval changes", () => {
    const samples = [
      sample(0, 300),
      sample(300_000, 300),
      sample(600_000, 60),
      sample(660_000, 60),
      sample(720_000, 60),
    ];
    expect(computeGaps(samples, 0, 780_000)).toEqual([]);
  });

  it("reports a gap when a collection round is missed and at the edges when closed", () => {
    const missed = [sample(0, 300), sample(900_000, 300)];
    expect(computeGaps(missed, 0, 1_200_000)).toEqual([{ from: 300_000, to: 900_000 }]);
    const closed = computeGaps([sample(300_000, 300), sample(1_200_000, 300)], 0, 1_800_000);
    expect(closed).toEqual([
      { from: 600_000, to: 1_200_000 },
      { from: 1_500_000, to: 1_800_000 },
    ]);
    expect(computeGaps([], 0, 1_000)).toEqual([{ from: 0, to: 1_000 }]);
  });

  it("returns a full-window gap when no samples exist", () => {
    const response = buildSeriesResponse(
      { connectionId: "fixture-pg", metric: "qps", from: 1_000, to: 5_000, stepSec: 60 },
      [],
    );
    expect(response.points.every((point) => point.value === null)).toBe(true);
    expect(response.gaps).toEqual([{ from: 1_000, to: 5_000 }]);
  });

  it("judges capacity and replication gaps by their own hourly cadence, not the core interval", () => {
    const hour = 3_600_000;
    const samples = [
      {
        timestamp: 0,
        intervalSec: 3_600,
        scope: "capacity" as const,
        values: { ...emptyMetricValues(), total_size_bytes: 100 } as MetricValues,
      },
      {
        timestamp: hour,
        intervalSec: 3_600,
        scope: "capacity" as const,
        values: { ...emptyMetricValues(), total_size_bytes: 200 } as MetricValues,
      },
      {
        timestamp: 2 * hour,
        intervalSec: 3_600,
        scope: "capacity" as const,
        values: { ...emptyMetricValues(), total_size_bytes: 300 } as MetricValues,
      },
      {
        timestamp: 0,
        intervalSec: 3_600,
        scope: "replication" as const,
        values: { ...emptyMetricValues(), replication_lag_sec: 2 } as MetricValues,
      },
      {
        timestamp: hour,
        intervalSec: 3_600,
        scope: "replication" as const,
        values: { ...emptyMetricValues(), replication_lag_sec: 3 } as MetricValues,
      },
    ];
    const capacity = buildSeriesResponse(
      { connectionId: "fixture-pg", metric: "total_size_bytes", from: 0, to: 3 * hour },
      samples,
    );
    expect(capacity.gaps).toEqual([]);
    expect(capacity.stepSec).toBeGreaterThanOrEqual(3_600);
    expect(capacity.points.map((point) => point.value)).toEqual([100, 200, 300]);

    const replication = buildSeriesResponse(
      { connectionId: "fixture-pg", metric: "replication_lag_sec", from: 0, to: 2 * hour },
      samples,
    );
    expect(replication.gaps).toEqual([]);
    expect(replication.points.map((point) => point.value)).toEqual([2, 3]);

    // A genuinely missing hourly capture is still a gap.
    const missing = buildSeriesResponse(
      { connectionId: "fixture-pg", metric: "total_size_bytes", from: 0, to: 4 * hour },
      samples.filter((sample) => sample.timestamp !== hour),
    );
    expect(missing.gaps.length).toBeGreaterThan(0);
  });
});

describe("estimated daily calls", () => {
  it("counts core rounds plus 15-minute slow queries and hourly capacity/replication", () => {
    const settings = {
      sampleIntervalSec: 300,
      retentionDays: 7,
      connections: {
        a: { enabled: true, environment: "production" as const },
        b: { enabled: true, environment: "development" as const },
        c: { enabled: false, environment: "development" as const },
      },
      dbxMcpPath: null,
    };
    // (288 core + 96 slow + 24 capacity + 24 replication) * 2 enabled
    expect(estimateDailyCalls(settings)).toBe(864);
    expect(estimateDailyCalls({ ...settings, sampleIntervalSec: 60 })).toBe((1440 + 96 + 24 + 24) * 2);
    expect(estimateDailyCalls({ ...settings, sampleIntervalSec: 3600 })).toBe((24 + 24 + 24 + 24) * 2);
  });

  it("converts 5-minute rule counts by duration", () => {
    expect(alertRequiredCount(2, 300)).toBe(2);
    expect(alertRequiredCount(2, 60)).toBe(10);
    expect(alertRequiredCount(3, 300)).toBe(3);
    expect(alertRequiredCount(3, 60)).toBe(15);
  });

  it("counts PostgreSQL capacity as two calls and skips unavailable slow queries", () => {
    const settings = {
      sampleIntervalSec: 300,
      retentionDays: 7,
      connections: { pg: { enabled: true, environment: "production" as const } },
      dbxMcpPath: null,
    };
    // 288 core + 96 slow + 2 * 24 capacity + 24 replication probe
    expect(estimateDailyCalls(settings, { connections: { pg: { engine: "postgres" } } })).toBe(
      288 + 96 + 48 + 24,
    );
    expect(
      estimateDailyCalls(settings, {
        connections: { pg: { engine: "postgres", slowQueriesAvailable: false } },
      }),
    ).toBe(288 + 48 + 24);
    // A configured replication setup is checked every 15 minutes.
    expect(
      estimateDailyCalls(settings, {
        connections: { pg: { engine: "postgres", slowQueriesAvailable: false, replicationConfigured: true } },
      }),
    ).toBe(288 + 48 + 96);
  });

  it("counts auxiliary queries by what actually runs at long intervals", () => {
    const settings = {
      sampleIntervalSec: 3_600,
      retentionDays: 7,
      connections: { pg: { enabled: true, environment: "production" as const } },
      dbxMcpPath: null,
    };
    // 24 core rounds; slow/capacity/replication each run on every round at 1h.
    expect(
      estimateDailyCalls(settings, { connections: { pg: { engine: "postgres" } } }),
    ).toBe(24 + 24 + 48 + 24);
  });
});
