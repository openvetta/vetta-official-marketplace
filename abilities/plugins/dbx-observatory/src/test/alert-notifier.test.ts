import { afterEach, describe, expect, it, vi } from "vitest";
import type { PluginUiApi } from "@vetta-org/plugin-sdk";
import type { AlertEntry, OverviewResponse } from "../../service/src/contract";
import { createFakeObservatoryApi, FIXTURE_NOW } from "./fixtures/observatory-fixtures";
import { ProductionAlertNotifier } from "../features/workbench/services/production-alert-notifier";
import { translate } from "./translation";

function makeAlert(changes: Partial<AlertEntry> = {}): AlertEntry {
  return {
    id: "alert-connections",
    connectionId: "fixture-pg",
    rule: "connections_high",
    severity: "warning",
    state: "firing",
    metric: "connections_used",
    value: 92,
    threshold: 90,
    triggeredAt: FIXTURE_NOW - 60_000,
    updatedAt: FIXTURE_NOW - 60_000,
    resolvedAt: null,
    ...changes,
  };
}

function createAlertApi(initial: AlertEntry[] = []): {
  api: ReturnType<typeof createFakeObservatoryApi>;
  setAlerts: (alerts: AlertEntry[]) => void;
} {
  const base = createFakeObservatoryApi("normal");
  let alerts = structuredClone(initial);
  const api = {
    ...base,
    async overview(): Promise<OverviewResponse> {
      const overview = await base.overview();
      return { ...overview, alerts: structuredClone(alerts) };
    },
  };
  return {
    api,
    setAlerts(next) {
      alerts = structuredClone(next);
    },
  };
}

const notifiers: ProductionAlertNotifier[] = [];
afterEach(() => {
  while (notifiers.length > 0) notifiers.pop()!.dispose();
});

function createNotifier(
  api: ReturnType<typeof createFakeObservatoryApi>,
  notify: ReturnType<typeof vi.fn>,
): ProductionAlertNotifier {
  const notifier = new ProductionAlertNotifier({
    api,
    notify: notify as unknown as PluginUiApi["notify"],
    t: (key, params) => translate("en", key, params),
    getLocale: () => "en",
    viewId: "observatory",
  });
  notifiers.push(notifier);
  return notifier;
}

describe("ProductionAlertNotifier", () => {
  it("uses the first read as a baseline, then notifies once per new alert and severity increase", async () => {
    const existing = makeAlert({ id: "alert-existing" });
    const { api, setAlerts } = createAlertApi([existing]);
    const notify = vi.fn();
    const notifier = createNotifier(api, notify);

    await notifier.pollNow();
    expect(notify).not.toHaveBeenCalled();

    const newAlert = makeAlert({
      id: "alert-new",
      rule: "slow_response",
      metric: "response_ms",
      value: 4_200,
      threshold: 3_000,
    });
    setAlerts([existing, newAlert]);
    await notifier.pollNow();
    expect(notify).toHaveBeenCalledTimes(1);
    const first = notify.mock.calls[0]![0] as {
      title: string;
      message: string;
      system: boolean;
      variant: string;
      openView: unknown;
    };
    expect(first.system).toBe(true);
    expect(first.variant).toBe("warning");
    expect(first.title).toBe("New DBX alerts: 1");
    expect(first.message).toContain("Fixture Postgres (PostgreSQL)");
    expect(first.message).toContain("Response is slow");
    expect(first.openView).toEqual({ viewId: "observatory", params: { tab: "alerts" } });

    await notifier.pollNow();
    expect(notify).toHaveBeenCalledTimes(1);

    setAlerts([existing, { ...newAlert, severity: "critical", updatedAt: FIXTURE_NOW }]);
    await notifier.pollNow();
    expect(notify).toHaveBeenCalledTimes(2);

    setAlerts([]);
    await notifier.pollNow();
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("merges several new production alerts into one notification and ignores development connections", async () => {
    const { api, setAlerts } = createAlertApi([]);
    const notify = vi.fn();
    const notifier = createNotifier(api, notify);

    await notifier.pollNow();
    expect(notify).not.toHaveBeenCalled();

    setAlerts([
      makeAlert({ id: "pg-connections" }),
      makeAlert({
        id: "pg-slow",
        rule: "slow_response",
        metric: "response_ms",
        value: 4_200,
        threshold: 3_000,
        severity: "critical",
      }),
      makeAlert({
        id: "mysql-slow",
        connectionId: "fixture-mysql",
        rule: "slow_response",
        metric: "response_ms",
        value: 9_000,
        threshold: 3_000,
        severity: "critical",
      }),
    ]);
    await notifier.pollNow();

    expect(notify).toHaveBeenCalledTimes(1);
    const options = notify.mock.calls[0]![0] as { title: string; message: string };
    expect(options.title).toBe("New DBX alerts: 2");
    expect(options.message.split("\n")).toHaveLength(2);
    expect(options.message).toContain("Fixture Postgres (PostgreSQL)");
    expect(options.message).not.toContain("Fixture MySQL");

    // The development alert is remembered; it never notifies and never leaks in.
    await notifier.pollNow();
    expect(notify).toHaveBeenCalledTimes(1);
  });
});
