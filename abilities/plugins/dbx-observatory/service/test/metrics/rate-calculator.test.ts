import { describe, expect, it } from "vitest";
import {
  RATE_REASONS,
  computeRates,
  emptyCounterSample,
  type CounterSample,
  type RateSample,
} from "../../src/metrics/index";

function sample(
  at: number,
  overrides: Partial<CounterSample> = {},
): RateSample {
  return {
    at,
    counters: {
      ...emptyCounterSample(),
      uptimeSec: 1000,
      commits: 100,
      rollbacks: 10,
      queryCalls: 500,
      cacheHits: 9000,
      cacheMisses: 1000,
      tmpTables: 100,
      tmpDiskTables: 10,
      tempFiles: 5,
      tempBytes: 4096,
      deadlocks: 1,
      statsReset: "2026-01-01T00:00:00Z",
      ...overrides,
    },
  };
}

describe("computeRates", () => {
  it("returns baseline with null rates on the first sample", () => {
    const result = computeRates(null, sample(300_000));
    expect(result.status).toBe("baseline");
    expect(result.reasons).toEqual([RATE_REASONS.firstSample]);
    expect(result.resetBaseline).toBe(true);
    expect(result.intervalSec).toBeNull();
    expect(result.metrics).toEqual({
      tps: null,
      qps: null,
      rollback_ratio: null,
      cache_hit_ratio: null,
      deadlocks_delta: null,
      temp_disk_ratio: null,
    });
  });

  it("computes rates and ratios over a normal 300 second interval", () => {
    const previous = sample(0, {
      commits: 100,
      rollbacks: 10,
      queryCalls: 1000,
      cacheHits: 5000,
      cacheMisses: 500,
      tmpTables: 20,
      tmpDiskTables: 2,
      deadlocks: 1,
    });
    const current = sample(300_000, {
      uptimeSec: 1300,
      commits: 400,
      rollbacks: 25,
      queryCalls: 4000,
      cacheHits: 6500,
      cacheMisses: 525,
      tmpTables: 40,
      tmpDiskTables: 8,
      deadlocks: 4,
    });
    const result = computeRates(previous, current);
    expect(result.status).toBe("ok");
    expect(result.reasons).toEqual([]);
    expect(result.intervalSec).toBe(300);
    expect(result.resetBaseline).toBe(false);
    expect(result.metrics.tps).toBeCloseTo((300 + 15) / 300);
    expect(result.metrics.qps).toBeCloseTo(3000 / 300);
    expect(result.metrics.rollback_ratio).toBeCloseTo(15 / 315);
    expect(result.metrics.cache_hit_ratio).toBeCloseTo(1500 / 1525);
    expect(result.metrics.deadlocks_delta).toBe(3);
    expect(result.metrics.temp_disk_ratio).toBeCloseTo(6 / 20);
  });

  it("returns null ratios when there is no traffic in the interval", () => {
    const previous = sample(0);
    const current = sample(300_000, { uptimeSec: 1300 });
    const result = computeRates(previous, current);
    expect(result.status).toBe("ok");
    expect(result.metrics.tps).toBe(0);
    expect(result.metrics.qps).toBe(0);
    expect(result.metrics.rollback_ratio).toBeNull();
    expect(result.metrics.cache_hit_ratio).toBeNull();
    expect(result.metrics.deadlocks_delta).toBe(0);
    expect(result.metrics.temp_disk_ratio).toBeNull();
  });

  it("returns null for counters that are unavailable instead of zero", () => {
    const previous = sample(0, {
      commits: null,
      rollbacks: null,
      queryCalls: null,
      cacheHits: null,
      cacheMisses: null,
      tmpTables: null,
      tmpDiskTables: null,
      deadlocks: null,
    });
    const current = sample(300_000, {
      uptimeSec: 1300,
      commits: null,
      rollbacks: null,
      queryCalls: null,
      cacheHits: null,
      cacheMisses: null,
      tmpTables: null,
      tmpDiskTables: null,
      deadlocks: null,
    });
    const result = computeRates(previous, current);
    expect(result.status).toBe("ok");
    expect(result.metrics.tps).toBeNull();
    expect(result.metrics.qps).toBeNull();
    expect(result.metrics.rollback_ratio).toBeNull();
    expect(result.metrics.cache_hit_ratio).toBeNull();
    expect(result.metrics.deadlocks_delta).toBeNull();
    expect(result.metrics.temp_disk_ratio).toBeNull();
  });

  it("detects a restart when uptime decreases", () => {
    const previous = sample(0, { uptimeSec: 5000 });
    const current = sample(300_000, { uptimeSec: 100, commits: 120 });
    const result = computeRates(previous, current);
    expect(result.status).toBe("reset");
    expect(result.reasons).toContain(RATE_REASONS.uptimeDecreased);
    expect(result.resetBaseline).toBe(true);
    expect(result.metrics.tps).toBeNull();
    expect(result.metrics.qps).toBeNull();
  });

  it("detects a PostgreSQL stats reset timestamp change", () => {
    const previous = sample(0);
    const current = sample(300_000, {
      uptimeSec: 1300,
      statsReset: "2026-01-02T00:00:00Z",
    });
    const result = computeRates(previous, current);
    expect(result.status).toBe("reset");
    expect(result.reasons).toContain(RATE_REASONS.statsResetChanged);
    expect(result.metrics.tps).toBeNull();
  });

  it("detects counter regression and reports which counters regressed", () => {
    const previous = sample(0, { commits: 500, rollbacks: 20 });
    const current = sample(300_000, {
      uptimeSec: 1300,
      commits: 10,
      rollbacks: 5,
    });
    const result = computeRates(previous, current);
    expect(result.status).toBe("reset");
    expect(result.reasons).toContain(RATE_REASONS.counterRegressed);
    expect(result.regressedCounters).toEqual(["commits", "rollbacks"]);
    expect(result.metrics.tps).toBeNull();
    expect(result.metrics.rollback_ratio).toBeNull();
  });

  it("treats queryCalls regression as qps-only loss (pg_stat_statements eviction)", () => {
    const previous = sample(0, {
      commits: 100,
      rollbacks: 10,
      queryCalls: 5000,
      cacheHits: 5000,
      cacheMisses: 500,
      tmpTables: 20,
      tmpDiskTables: 2,
      deadlocks: 1,
    });
    const current = sample(300_000, {
      uptimeSec: 1300,
      commits: 400,
      rollbacks: 25,
      queryCalls: 3000,
      cacheHits: 6500,
      cacheMisses: 525,
      tmpTables: 40,
      tmpDiskTables: 8,
      deadlocks: 4,
    });
    const result = computeRates(previous, current);
    expect(result.status).toBe("ok");
    expect(result.reasons).toEqual([RATE_REASONS.queryCallsRegressed]);
    expect(result.regressedCounters).toEqual(["queryCalls"]);
    expect(result.resetBaseline).toBe(false);
    expect(result.metrics.qps).toBeNull();
    expect(result.metrics.tps).toBeCloseTo((300 + 15) / 300);
    expect(result.metrics.rollback_ratio).toBeCloseTo(15 / 315);
    expect(result.metrics.cache_hit_ratio).toBeCloseTo(1500 / 1525);
    expect(result.metrics.deadlocks_delta).toBe(3);
    expect(result.metrics.temp_disk_ratio).toBeCloseTo(6 / 20);
  });

  it("still resets everything when another counter regresses alongside queryCalls", () => {
    const previous = sample(0, { commits: 500, queryCalls: 5000 });
    const current = sample(300_000, {
      uptimeSec: 1300,
      commits: 10,
      queryCalls: 3000,
    });
    const result = computeRates(previous, current);
    expect(result.status).toBe("reset");
    expect(result.reasons).toEqual(
      expect.arrayContaining([
        RATE_REASONS.counterRegressed,
        RATE_REASONS.queryCallsRegressed,
      ]),
    );
    expect(result.metrics.tps).toBeNull();
    expect(result.metrics.qps).toBeNull();
  });

  it("rejects abnormal intervals (too short, too long, non-positive)", () => {
    const previous = sample(10_000);
    const tooShort = computeRates(previous, sample(13_000));
    expect(tooShort.status).toBe("interval_anomaly");
    expect(tooShort.reasons).toEqual([RATE_REASONS.intervalOutOfRange]);
    expect(tooShort.metrics.tps).toBeNull();

    const tooLong = computeRates(previous, sample(10_000 + 7201 * 1000));
    expect(tooLong.status).toBe("interval_anomaly");

    const sameTime = computeRates(previous, sample(10_000));
    expect(sameTime.status).toBe("interval_anomaly");

    const backwards = computeRates(previous, sample(5_000));
    expect(backwards.status).toBe("interval_anomaly");

    const custom = computeRates(previous, sample(15_000), {
      minIntervalSec: 1,
      maxIntervalSec: 100,
    });
    expect(custom.status).toBe("ok");
    expect(custom.intervalSec).toBe(5);
  });

  it("allows zero rollback ratio when only commits happened", () => {
    const previous = sample(0, { commits: 100, rollbacks: 10 });
    const current = sample(300_000, {
      uptimeSec: 1300,
      commits: 200,
      rollbacks: 10,
    });
    const result = computeRates(previous, current);
    expect(result.status).toBe("ok");
    expect(result.metrics.rollback_ratio).toBe(0);
  });
});
