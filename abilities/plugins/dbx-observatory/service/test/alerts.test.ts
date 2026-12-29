import { describe, expect, it } from "vitest";
import {
  createEmptyAlertState,
  evaluateAlerts,
  type AlertEngineState,
  type AlertEvaluationInput,
} from "../src/alerts";
import { emptyMetricValues, type MetricValues, type TableCapacityEntry } from "../src/contract";
import { metricValues } from "./helpers/fake-collector";

function input(overrides: Partial<AlertEvaluationInput> = {}): AlertEvaluationInput {
  return {
    connectionId: "fixture-pg",
    environment: "production",
    now: 1_000_000,
    intervalSec: 300,
    metrics: metricValues(),
    failure: null,
    replication: null,
    tables: null,
    medianResponseMs24h: null,
    ...overrides,
  };
}

function evaluateMany(
  state: AlertEngineState,
  count: number,
  overrides: Partial<AlertEvaluationInput> = {},
): AlertEngineState {
  let next = state;
  for (let index = 0; index < count; index += 1) {
    next = evaluateAlerts(next, input({ ...overrides, now: (overrides.now ?? 1_000_000) + index * 300_000 }));
  }
  return next;
}

describe("alert evaluation", () => {
  it("ignores development connections and resolves their alerts", () => {
    const dev = evaluateMany(createEmptyAlertState(), 5, {
      environment: "development",
      metrics: metricValues({ connections_used: 99, connections_max: 100 }),
    });
    expect(Object.values(dev.alerts)).toHaveLength(0);
    const fired = evaluateMany(createEmptyAlertState(), 3, {
      metrics: metricValues({ connections_used: 99, connections_max: 100 }),
    });
    expect(Object.values(fired.alerts)[0]?.state).toBe("firing");
    const resolved = evaluateAlerts(fired, input({ environment: "development" }));
    expect(Object.values(resolved.alerts)[0]?.state).toBe("resolved");
  });

  it("only counts real connection failures as unavailable, never dbx-mcp or DBX denials", () => {
    const denied = evaluateMany(createEmptyAlertState(), 10, {
      metrics: null,
      failure: { code: "connection_denied", message: "CONNECTION_OUT_OF_SCOPE" },
    });
    expect(Object.values(denied.alerts)).toHaveLength(0);
    const mcpDown = evaluateMany(createEmptyAlertState(), 10, {
      metrics: null,
      failure: { code: "dbx_mcp_failed", message: "DBX_NOT_RUNNING" },
    });
    expect(Object.values(mcpDown.alerts)).toHaveLength(0);
    const failed = evaluateMany(createEmptyAlertState(), 3, {
      metrics: null,
      failure: { code: "connection_failed", message: "connection refused" },
    });
    expect(Object.values(failed.alerts)[0]).toMatchObject({ rule: "unavailable", severity: "critical", state: "firing" });
    const auth = evaluateMany(createEmptyAlertState(), 2, {
      metrics: null,
      failure: { code: "connection_failed", message: "authentication failed" },
    });
    expect(Object.values(auth.alerts)[0]?.rule).toBe("unavailable");
  });

  it("converts 5-minute consecutive counts by duration", () => {
    const at60 = evaluateMany(
      createEmptyAlertState(),
      9,
      {
        intervalSec: 60,
        metrics: metricValues({ connections_used: 90, connections_max: 100 }),
      },
    );
    expect(Object.values(at60.alerts)).toHaveLength(0);
    const tenth = evaluateAlerts(at60, input({
      intervalSec: 60,
      now: 1_000_000 + 9 * 60_000,
      metrics: metricValues({ connections_used: 90, connections_max: 100 }),
    }));
    expect(Object.values(tenth.alerts)[0]).toMatchObject({ rule: "connections_high", severity: "critical" });
  });

  it("does not trigger or recover on null values", () => {
    const firing = evaluateMany(createEmptyAlertState(), 2, {
      metrics: metricValues({ response_ms: 12_000 }),
    });
    expect(Object.values(firing.alerts)[0]?.rule).toBe("slow_response");
    const stillFiring = evaluateAlerts(firing, input({ metrics: { ...emptyMetricValues() } }));
    expect(Object.values(stillFiring.alerts)[0]?.state).toBe("firing");
    const stillEmpty = evaluateAlerts(createEmptyAlertState(), input({ metrics: { ...emptyMetricValues() } }));
    expect(Object.values(stillEmpty.alerts)).toHaveLength(0);
  });

  it("does not alert when the database restarted", () => {
    let state = evaluateMany(createEmptyAlertState(), 1, {
      metrics: metricValues({ uptime_sec: 10_000 }),
    });
    state = evaluateAlerts(state, input({
      now: 2_000_000,
      metrics: metricValues({
        uptime_sec: 10,
        connections_used: 95,
        connections_max: 100,
        response_ms: 20_000,
      }),
    }));
    expect(Object.values(state.alerts).filter((alert) => alert.state === "firing")).toHaveLength(0);
  });

  it("recovers after consecutive healthy rounds", () => {
    const firing = evaluateMany(createEmptyAlertState(), 2, {
      metrics: metricValues({ response_ms: 12_000 }),
    });
    const one = evaluateAlerts(firing, input({ metrics: metricValues({ response_ms: 100 }) }));
    expect(Object.values(one.alerts)[0]?.state).toBe("firing");
    const two = evaluateAlerts(one, input({ now: 1_200_000, metrics: metricValues({ response_ms: 100 }) }));
    expect(Object.values(two.alerts)[0]?.state).toBe("resolved");
  });

  it("handles deadlocks rolling sum and recovery over 15 minutes", () => {
    let state = evaluateMany(createEmptyAlertState(), 2, {
      metrics: metricValues({ deadlocks_delta: 2 }),
    });
    expect(Object.values(state.alerts)[0]).toMatchObject({ rule: "deadlocks", severity: "warning" });
    state = evaluateAlerts(state, input({ now: 1_600_000, metrics: metricValues({ deadlocks_delta: 8 }) }));
    expect(Object.values(state.alerts)[0]).toMatchObject({ rule: "deadlocks", severity: "critical" });
    for (let index = 0; index < 3; index += 1) {
      state = evaluateAlerts(state, input({
        now: 3_000_000 + index * 300_000,
        metrics: metricValues({ deadlocks_delta: 0 }),
      }));
      if (index < 2) expect(Object.values(state.alerts)[0]?.state).toBe("firing");
    }
    expect(Object.values(state.alerts)[0]?.state).toBe("resolved");
  });

  it("handles cache, temp disk, replication and dead tuples rules", () => {
    let state = evaluateMany(createEmptyAlertState(), 3, {
      metrics: metricValues({ cache_hit_ratio: 0.85, temp_disk_ratio: 0.3 }),
      cacheAccessesDelta: 5_000,
      tempTablesDelta: 200,
    });
    const rules = Object.values(state.alerts).map((alert) => alert.rule);
    expect(rules).toContain("cache_hit_low");
    expect(rules).toContain("temp_disk_high");

    let repl = evaluateMany(createEmptyAlertState(), 2, { replication: { state: "stopped", lagSec: null } });
    expect(Object.values(repl.alerts)[0]).toMatchObject({ rule: "replication_lag", severity: "critical" });
    repl = evaluateMany(createEmptyAlertState(), 2, { replication: { state: "replicating", lagSec: 50 } });
    expect(Object.values(repl.alerts)[0]).toMatchObject({ rule: "replication_lag", severity: "warning" });
    repl = evaluateMany(createEmptyAlertState(), 2, { replication: { state: "not_configured", lagSec: null } });
    expect(Object.values(repl.alerts)).toHaveLength(0);

    const tables: TableCapacityEntry[] = [{
      connectionId: "fixture-pg",
      database: "fixture_app",
      schema: "public",
      table: "orders",
      totalBytes: 1000,
      tableBytes: 800,
      indexBytes: 200,
      freeBytes: 0,
      estimatedRows: 500_000,
      deadTuples: 20_000,
      deadTupleRatio: 0.25,
      capturedAt: 1,
    }];
    state = evaluateMany(createEmptyAlertState(), 36, { tables });
    expect(Object.values(state.alerts).find((alert) => alert.rule === "dead_tuples_high")?.severity).toBe("warning");
  });

  it("keeps the same alert across a simulated restart without re-triggering", () => {
    const first = evaluateMany(createEmptyAlertState(), 2, {
      metrics: metricValues({ response_ms: 12_000 }),
    });
    const alert = Object.values(first.alerts)[0]!;
    const persisted = JSON.parse(JSON.stringify(first)) as AlertEngineState;
    const second = evaluateAlerts(persisted, input({
      now: 9_000_000,
      metrics: metricValues({ response_ms: 12_000 }),
    }));
    const same = Object.values(second.alerts)[0]!;
    expect(same.triggeredAt).toBe(alert.triggeredAt);
    expect(Object.values(second.alerts)).toHaveLength(1);
  });
});
