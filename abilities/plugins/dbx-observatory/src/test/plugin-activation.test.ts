import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  PluginActivationCleanup,
  PluginAgentToolRegistration,
  PluginContext,
  PluginServiceRequest,
  PluginServiceStatus,
  PluginWorkspaceViewProps,
} from "@vetta-org/plugin-sdk";
import type { AlertEntry, OverviewResponse } from "../../service/src/contract";
import plugin from "../index";
import { FIXTURE_NOW, createFakeObservatoryApi } from "./fixtures/observatory-fixtures";
import { translate } from "./translation";

const READY_STATUS: PluginServiceStatus = {
  serviceId: "dbx",
  phase: "ready",
  version: "0.1.0",
  installed: true,
  recentOutput: "",
};

function alert(overrides: Partial<AlertEntry> = {}): AlertEntry {
  return {
    id: "alert-connections",
    connectionId: "fixture-pg",
    rule: "connections_high",
    severity: "critical",
    state: "firing",
    metric: "connections_used",
    value: 92,
    threshold: 90,
    triggeredAt: FIXTURE_NOW,
    updatedAt: FIXTURE_NOW,
    resolvedAt: null,
    ...overrides,
  };
}

interface ActivationHost {
  ctx: PluginContext;
  notifications: Array<Record<string, unknown>>;
  tools: Map<string, PluginAgentToolRegistration<any>>;
  views: Array<{ id: string; label: string; component: (props: PluginWorkspaceViewProps) => unknown }>;
  setServiceDown(down: boolean): void;
  setAlerts(alerts: AlertEntry[]): void;
}

/**
 * Minimal host: the first service start fails (getStatus rejects), and the local service
 * starts answering later, like a background restart that eventually succeeds.
 */
function createActivationHost(): ActivationHost {
  const notifications: Array<Record<string, unknown>> = [];
  const tools = new Map<string, PluginAgentToolRegistration<any>>();
  const views: ActivationHost["views"] = [];
  const base = createFakeObservatoryApi("normal");
  let serviceDown = true;
  let alerts: AlertEntry[] = [];

  const ctx = {
    permissions: { has: () => true, require: () => undefined },
    i18n: {
      locale: "en",
      t: (key: string, params?: Record<string, string | number>) => translate("en", key, params),
      onChange: () => ({ dispose: () => undefined }),
    },
    ui: {
      registerWorkspaceView: (contribution: {
        id: string;
        label: string;
        component: (props: PluginWorkspaceViewProps) => unknown;
      }) => {
        views.push({ id: contribution.id, label: contribution.label, component: contribution.component });
        return { dispose: () => undefined };
      },
      setWorkspaceViewHeader: () => undefined,
      notify: (options: Record<string, unknown>) => {
        notifications.push(options);
      },
    },
    agent: {
      registerTool: (registration: PluginAgentToolRegistration<any>) => {
        const key = registration.name ?? registration.id;
        tools.set(key, registration);
        return {
          dispose: () => {
            tools.delete(key);
          },
        };
      },
    },
    services: {
      getStatus: async () => {
        throw new Error("The local service has not started yet.");
      },
      install: async () => READY_STATUS,
      start: async () => READY_STATUS,
      stop: async () => READY_STATUS,
      getPlatform: async () => ({ tag: "darwin-arm64" }),
      onStatusChange: () => ({ dispose: () => undefined }),
      request: async (_serviceId: string, _request: PluginServiceRequest) => {
        if (serviceDown) throw new Error("connect ECONNREFUSED 127.0.0.1");
        const overview: OverviewResponse = { ...(await base.overview()), alerts: structuredClone(alerts) };
        return { ok: true, status: 200, statusText: "OK", headers: {}, body: overview };
      },
    },
  } as unknown as PluginContext;

  return {
    ctx,
    notifications,
    tools,
    views,
    setServiceDown: (down) => {
      serviceDown = down;
    },
    setAlerts: (next) => {
      alerts = structuredClone(next);
    },
  };
}

function activate(host: ActivationHost): () => void {
  const result = plugin.activate(host.ctx) as PluginActivationCleanup | undefined;
  if (typeof result !== "function") throw new Error("Expected an activation cleanup function");
  return () => {
    void result();
  };
}

let disposePlugin: (() => void) | undefined;

afterEach(() => {
  disposePlugin?.();
  disposePlugin = undefined;
  vi.useRealTimers();
});

describe("plugin activation", () => {
  it("keeps production alert reminders polling after the first service start failed", async () => {
    vi.useFakeTimers();
    const host = createActivationHost();
    disposePlugin = activate(host);

    // First start fails while the reminders are already polling: the user is told once.
    await vi.advanceTimersByTimeAsync(0);
    expect(host.notifications).toHaveLength(1);
    expect(host.notifications[0]!.message).toBe("The local DBX observatory service could not start");

    // The service later comes up on its own (background restart succeeded). Polling while it
    // was down skipped quietly; the first successful read is only the baseline.
    host.setServiceDown(false);
    host.setAlerts([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(host.notifications).toHaveLength(1);

    // A new alert on a production connection now raises a reminder.
    host.setAlerts([alert({ id: "alert-new", triggeredAt: FIXTURE_NOW + 60_000 })]);
    await vi.advanceTimersByTimeAsync(60_000);
    const reminders = host.notifications.filter((entry) => entry.title === "New DBX alerts: 1");
    expect(reminders).toHaveLength(1);
    expect(reminders[0]!.system).toBe(true);
    expect(reminders[0]!.message).toContain("Fixture Postgres (PostgreSQL)");
  });

  it("registers the workspace view and the five read-only tools, and releases the tools on dispose", () => {
    const host = createActivationHost();
    const dispose = activate(host);
    disposePlugin = dispose;

    expect(host.views.map((view) => view.id)).toEqual(["observatory"]);
    expect(host.views[0]!.label).toBe("%view.label%");
    expect(typeof host.views[0]!.component).toBe("function");

    expect([...host.tools.keys()].sort()).toEqual([
      "dbx_observatory_blocking",
      "dbx_observatory_capacity",
      "dbx_observatory_overview",
      "dbx_observatory_series",
      "dbx_observatory_slow_queries",
    ]);
    for (const tool of host.tools.values()) {
      // Host-rendered tool display names resolve through the locale catalogs.
      expect(tool.label).toMatch(/^%tool\.[a-z-]+\.label%$/);
      const key = tool.label!.slice(1, -1);
      expect(translate("en", key)).not.toBe(key);
      expect(translate("zh", key)).not.toBe(key);
      expect(translate("en", key)).not.toBe(translate("zh", key));
    }

    dispose();
    disposePlugin = undefined;
    expect(host.tools.size).toBe(0);
  });
});
