import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SETTINGS,
  connectionSettings,
  emptyMetricValues,
  type ConnectionsResponse,
  type ObservatorySettings,
  type OverviewResponse,
  type SeriesQuery,
  type SeriesResponse,
  type SettingsUpdate,
  type SlowQueriesResponse,
} from "../../service/src/contract";
import type { ObservatoryApi } from "../domain/observatory-client";
import {
  FIXTURE_NOW,
  createFakeObservatoryApi,
  fixtureAlerts,
  fixtureConnections,
  fixtureSettings,
  type FixtureScenario,
} from "./fixtures/observatory-fixtures";
import { TestWorkspace, createTestHost } from "./test-host";
import { setTestLocale, useTestTranslation } from "./translation";

vi.mock("@vetta-org/plugin-sdk", async (original) => {
  const actual = await original<typeof import("@vetta-org/plugin-sdk")>();
  return { ...actual, useTranslation: () => useTestTranslation() };
});

// jsdom has no layout, which the host's Switch and dropdown components observe.
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
Element.prototype.scrollIntoView = () => {};
Element.prototype.hasPointerCapture = () => false;

beforeEach(() => {
  setTestLocale("en");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderWorkspace(api: ObservatoryApi, start?: () => Promise<unknown>) {
  const host = createTestHost();
  const utils = render(<TestWorkspace host={host} api={api} start={start} />);
  return { host, ...utils };
}

function estimateDailyCalls(settings: ObservatorySettings): number {
  const enabled = Object.values(settings.connections).filter((entry) => entry.enabled).length;
  return enabled * Math.ceil(86_400 / settings.sampleIntervalSec) * 2;
}

function mergeSettings(settings: ObservatorySettings, update: SettingsUpdate): ObservatorySettings {
  const connections = { ...settings.connections };
  for (const [id, patch] of Object.entries(update.connections ?? {})) {
    const existing = connections[id] ?? { enabled: false, environment: "development" as const };
    connections[id] = { ...existing, ...patch };
  }
  return {
    sampleIntervalSec: update.sampleIntervalSec ?? settings.sampleIntervalSec,
    retentionDays: update.retentionDays ?? settings.retentionDays,
    connections,
    dbxMcpPath: update.dbxMcpPath !== undefined ? update.dbxMcpPath : settings.dbxMcpPath,
  };
}

function createSettingsBackedApi(
  initial: ObservatorySettings,
  scenario: FixtureScenario = "normal",
): { api: ObservatoryApi; base: ReturnType<typeof createFakeObservatoryApi>; updateCalls: SettingsUpdate[] } {
  const base = createFakeObservatoryApi(scenario);
  let settings = structuredClone(initial);
  const updateCalls: SettingsUpdate[] = [];
  const api: ObservatoryApi = {
    ...base,
    async overview() {
      const overview = await base.overview();
      return {
        ...overview,
        connections: overview.connections.map((connection) => ({
          ...connection,
          ...connectionSettings(settings, connection.id),
        })),
      };
    },
    async getSettings() {
      return { settings: structuredClone(settings), estimatedDailyCalls: estimateDailyCalls(settings) };
    },
    async updateSettings(update) {
      updateCalls.push(update);
      settings = mergeSettings(settings, update);
      return { settings: structuredClone(settings), estimatedDailyCalls: estimateDailyCalls(settings) };
    },
  };
  return { api, base, updateCalls };
}

function slowResponse(connectionId: string, template: string): SlowQueriesResponse {
  return {
    connectionId,
    capturedAt: FIXTURE_NOW,
    limitations: [],
    entries: [
      {
        connectionId,
        database: "app",
        queryId: `q-${connectionId}`,
        template,
        calls: 3,
        totalMs: 320,
        meanMs: 106,
        maxMs: 200,
        rowsExamined: 120,
        rowsSent: 3,
        noIndexUsed: 0,
        tempDiskTables: 0,
        deltaCalls: null,
        deltaTotalMs: null,
        capturedAt: FIXTURE_NOW,
      },
    ],
  };
}

describe("connections", () => {
  it("lets the user turn a connection on and mark it as production", async () => {
    const user = userEvent.setup();
    const { api, updateCalls } = createSettingsBackedApi(DEFAULT_SETTINGS, "normal");
    renderWorkspace(api);

    expect(await screen.findByText("No connections are turned on")).toBeTruthy();
    expect(updateCalls).toHaveLength(0);

    await user.click(screen.getByRole("switch", { name: "Watch Fixture Postgres" }));
    await waitFor(() => expect(updateCalls).toHaveLength(1));
    expect(updateCalls[0]).toEqual({ connections: { "fixture-pg": { enabled: true } } });

    const production = await screen.findByRole("button", { name: "Production" });
    await user.click(production);
    await waitFor(() => expect(updateCalls).toHaveLength(2));
    expect(updateCalls[1]).toEqual({ connections: { "fixture-pg": { environment: "production" } } });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Production" }).getAttribute("aria-pressed")).toBe("true"),
    );
  });

  it("distinguishes connections that share the same name", async () => {
    const base = createFakeObservatoryApi("normal");
    const duplicateConnections = [
      {
        ...fixtureConnections[0]!,
        name: "Orders",
        host: "pg-a.example",
        port: 5432,
        database: "app",
      },
      {
        ...fixtureConnections[1]!,
        name: "Orders",
        host: "mysql-b.example",
        port: 3306,
        database: "shop",
      },
    ];
    const api: ObservatoryApi = {
      ...base,
      async overview() {
        const overview = await base.overview();
        return { ...overview, connections: duplicateConnections };
      },
    };
    renderWorkspace(api);

    const rail = await screen.findByRole("complementary", { name: "Connections" });
    expect(within(rail).getByText("pg-a.example:5432 / app")).toBeTruthy();
    expect(within(rail).getByText("mysql-b.example:3306 / shop")).toBeTruthy();
    expect(
      within(rail).getByRole("switch", {
        name: "Watch Orders (PostgreSQL, pg-a.example:5432 / app)",
      }),
    ).toBeTruthy();
    expect(
      within(rail).getByRole("switch", {
        name: "Watch Orders (MySQL, mysql-b.example:3306 / shop)",
      }),
    ).toBeTruthy();
    const rowButtons = within(rail).getAllByRole("button", { name: /Orders/ });
    expect(rowButtons).toHaveLength(2);
    expect(rowButtons[0]?.textContent).toContain("PostgreSQL");
    expect(rowButtons[1]?.textContent).toContain("MySQL");
  });

  it("refreshes connections only when the button is clicked", async () => {
    const user = userEvent.setup();
    const base = createFakeObservatoryApi("normal");
    const connections = vi.fn(async (): Promise<ConnectionsResponse> => ({
      connections: fixtureConnections,
      fetchedAt: FIXTURE_NOW,
      source: "dbx_mcp",
      dbxMcp: { state: "ready", path: "/fixture/bin/dbx-mcp", version: "0.0.0", lastError: null },
    }));
    const overview = vi.fn(() => base.overview());
    const api: ObservatoryApi = { ...base, overview, connections } as ObservatoryApi & {
      connections: typeof connections;
    };
    renderWorkspace(api);

    await screen.findByRole("region", { name: "Current status" });
    expect(connections).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Refresh connections" }));
    await waitFor(() => expect(connections).toHaveBeenCalledWith(true));
  });

  it("reads the DBX connection list once on first open when the overview is empty", async () => {
    const { api: baseApi } = createSettingsBackedApi(DEFAULT_SETTINGS, "normal");
    const duplicateConnections = [
      {
        ...fixtureConnections[0]!,
        name: "Orders",
        host: "pg-a.example",
        port: 5432,
        database: "app",
      },
      {
        ...fixtureConnections[1]!,
        name: "Orders",
        host: "mysql-b.example",
        port: 3306,
        database: "shop",
      },
    ];
    let loaded = false;
    const connectionCalls: boolean[] = [];
    let resolveConnections!: (value: ConnectionsResponse) => void;
    const api: ObservatoryApi = {
      ...baseApi,
      async overview() {
        const overview = await baseApi.overview();
        return { ...overview, connections: loaded ? duplicateConnections : [] };
      },
      connections(refresh = false) {
        connectionCalls.push(refresh);
        return new Promise<ConnectionsResponse>((resolve) => {
          resolveConnections = resolve;
        });
      },
    };
    renderWorkspace(api);

    expect(await screen.findByText("Reading the connection list")).toBeTruthy();
    await waitFor(() => expect(connectionCalls).toEqual([false]));

    await act(async () => {
      loaded = true;
      resolveConnections({
        connections: duplicateConnections,
        fetchedAt: FIXTURE_NOW,
        source: "cache",
        dbxMcp: { state: "ready", path: "/fixture/bin/dbx-mcp", version: "0.0.0", lastError: null },
      });
    });

    expect(await screen.findByText("No connections are turned on")).toBeTruthy();
    expect(
      screen.getByRole("switch", {
        name: "Watch Orders (PostgreSQL, pg-a.example:5432 / app)",
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("switch", {
        name: "Watch Orders (MySQL, mysql-b.example:3306 / shop)",
      }),
    ).toBeTruthy();
    expect(connectionCalls).toEqual([false]);
  });

  it("only says there are no connections after the automatic read finishes empty", async () => {
    const { api: baseApi } = createSettingsBackedApi(DEFAULT_SETTINGS, "normal");
    let connectionCalls = 0;
    let resolveConnections!: (value: ConnectionsResponse) => void;
    const api: ObservatoryApi = {
      ...baseApi,
      async overview() {
        const overview = await baseApi.overview();
        return { ...overview, connections: [] };
      },
      connections() {
        connectionCalls += 1;
        return new Promise<ConnectionsResponse>((resolve) => {
          resolveConnections = resolve;
        });
      },
    };
    renderWorkspace(api);

    expect(await screen.findByText("Reading the connection list")).toBeTruthy();
    expect(screen.queryByText("No connections found in DBX")).toBeNull();
    await waitFor(() => expect(connectionCalls).toBe(1));
    await act(async () => {
      resolveConnections({
        connections: [],
        fetchedAt: FIXTURE_NOW,
        source: "cache",
        dbxMcp: { state: "ready", path: "/fixture/bin/dbx-mcp", version: "0.0.0", lastError: null },
      });
    });
    expect(await screen.findByText("No connections found in DBX")).toBeTruthy();
  });

  it("reads the connection list on first open when the service reports not_started", async () => {
    // A fresh data directory: dbx-mcp is found but only starts on the first call, so the
    // overview reports `not_started` with no connections. That must still trigger one read.
    const base = createFakeObservatoryApi("dbxMcpNotStarted");
    const connectionCalls: boolean[] = [];
    let loaded = false;
    let resolveConnections!: (value: ConnectionsResponse) => void;
    const api: ObservatoryApi = {
      ...base,
      async overview() {
        const overview = await base.overview();
        return loaded ? { ...overview, connections: structuredClone(fixtureConnections) } : overview;
      },
      connections(refresh = false) {
        connectionCalls.push(refresh);
        return new Promise<ConnectionsResponse>((resolve) => {
          resolveConnections = resolve;
        });
      },
    };
    renderWorkspace(api);

    expect(await screen.findByText("Reading the connection list")).toBeTruthy();
    expect(screen.queryByText("No connections found in DBX")).toBeNull();
    await waitFor(() => expect(connectionCalls).toEqual([false]));

    await act(async () => {
      loaded = true;
      resolveConnections({
        connections: fixtureConnections,
        fetchedAt: FIXTURE_NOW,
        source: "dbx_mcp",
        dbxMcp: { state: "ready", path: "/fixture/bin/dbx-mcp", version: "0.0.0", lastError: null },
      });
    });

    expect(await screen.findByText("Waiting for the first data from Fixture Postgres")).toBeTruthy();
    expect(screen.queryByText("No connections found in DBX")).toBeNull();
    expect(connectionCalls).toEqual([false]);
  });

  it("never says there are no connections while the first read is still pending", async () => {
    const base = createFakeObservatoryApi("dbxMcpNotStarted");
    let connectionCalls = 0;
    const api: ObservatoryApi = {
      ...base,
      connections() {
        connectionCalls += 1;
        return new Promise<ConnectionsResponse>(() => undefined);
      },
    };
    renderWorkspace(api);

    expect(await screen.findByText("Reading the connection list")).toBeTruthy();
    await waitFor(() => expect(connectionCalls).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.queryByText("No connections found in DBX")).toBeNull();
    expect(screen.getByText("Reading the connection list")).toBeTruthy();
    expect(connectionCalls).toBe(1);
  });

  it("does not retry the automatic connection read after it fails", async () => {
    const { api: baseApi } = createSettingsBackedApi(DEFAULT_SETTINGS, "normal");
    let connectionCalls = 0;
    const api: ObservatoryApi = {
      ...baseApi,
      async overview() {
        const overview = await baseApi.overview();
        return { ...overview, connections: [] };
      },
      async connections() {
        connectionCalls += 1;
        throw new Error("dbx-mcp is unavailable");
      },
    };
    renderWorkspace(api);

    expect(await screen.findByText("Couldn't read the connection list")).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(connectionCalls).toBe(1);
    expect(screen.getAllByRole("button", { name: "Refresh connections" }).length).toBeGreaterThan(0);
  });

  it("opens the alerts tab when the view is deep-linked with params", async () => {
    const api = createFakeObservatoryApi("withAlerts");
    const host = createTestHost();
    render(<TestWorkspace host={host} api={api} params={{ tab: "alerts" }} />);
    expect(await screen.findByText("Active alerts")).toBeTruthy();
  });
});

describe("overview", () => {
  it("shows — for missing values instead of zero", async () => {
    const api = createFakeObservatoryApi("limited");
    renderWorkspace(api);

    const throughput = await screen.findByRole("region", { name: "Throughput" });
    expect(within(throughput).getAllByText("—").length).toBeGreaterThan(0);
    expect(within(throughput).queryByText("0")).toBeNull();

    const connections = screen.getByRole("region", { name: "Connections" });
    expect(within(connections).getAllByText("—").length).toBeGreaterThanOrEqual(2);
  });

  it("explains every limitation in plain language and labels MySQL sizes as approximate", async () => {
    const user = userEvent.setup();
    const api = createFakeObservatoryApi("limited");
    renderWorkspace(api);

    expect(await screen.findByText("Slow query stats aren't enabled")).toBeTruthy();
    expect(screen.getAllByText("Some database sizes are hidden").length).toBeGreaterThan(0);
    expect(screen.queryByText(/pg_stat_statements_missing/)).toBeNull();

    const rail = screen.getByRole("complementary", { name: "Connections" });
    await user.click(within(rail).getByRole("button", { name: /Fixture MySQL/ }));
    await waitFor(() => expect(screen.getAllByText("MySQL's performance_schema is turned off").length).toBeGreaterThan(0));
    expect(screen.getByText("On MySQL, TPS counts explicit commits and rollbacks only.")).toBeTruthy();
    const more = await screen.findByRole("button", { name: /Other limitations: 2/ });
    await user.click(more);
    expect(await screen.findByText("Transaction state per session isn't available")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Details" }));
    expect(await screen.findByRole("region", { name: "Capacity" })).toBeTruthy();
    expect(screen.getAllByText(/Approx\. 620 MB/).length).toBeGreaterThan(0);
    expect(screen.getByText("On MySQL, sizes are estimates based on table statistics.")).toBeTruthy();
  });

  it("summarizes the active alert before the metrics and marks affected items", async () => {
    const api = createFakeObservatoryApi("withAlerts");
    renderWorkspace(api);

    expect(await screen.findByText(/Active alert: Connections are almost full/)).toBeTruthy();
    expect(screen.getByText(/92% of connections are in use/)).toBeTruthy();
    const status = screen.getByRole("region", { name: "Status & response" });
    expect(within(status).getByRole("img", { name: "Has an active alert" })).toBeTruthy();
    const connections = screen.getByRole("region", { name: "Connections" });
    expect(within(connections).getByRole("img", { name: "Has an active alert" })).toBeTruthy();
  });

  it("labels old slow-query results when collection is now unavailable", async () => {
    const api = createFakeObservatoryApi("limited");
    renderWorkspace(api);

    expect(await screen.findByText(/These are old results from/)).toBeTruthy();
    expect(screen.getAllByText("Slow query stats aren't enabled").length).toBeGreaterThan(0);
    expect(screen.getByText(/SELECT id, total FROM orders/)).toBeTruthy();
  });

  it("loads PostgreSQL tables only after a database is chosen", async () => {
    const user = userEvent.setup();
    const api = createFakeObservatoryApi("normal");
    renderWorkspace(api);

    await screen.findByRole("region", { name: "Current status" });
    const capacityCallsBefore = api.calls.filter((call) => call.method === "capacity");
    expect(capacityCallsBefore.length).toBeGreaterThan(0);
    expect(
      capacityCallsBefore.every((call) => (call.args[0] as { database?: string }).database === undefined),
    ).toBe(true);

    await user.click(screen.getByRole("button", { name: "Details" }));
    const capacity = await screen.findByRole("region", { name: "Capacity" });
    expect(within(capacity).queryByText(/public\.events/)).toBeNull();

    await user.click(within(capacity).getByRole("button", { name: /fixture_analytics/ }));
    expect(await within(capacity).findByText(/public\.events/)).toBeTruthy();
    expect(within(capacity).getByText(/Dead tuples 2,800/)).toBeTruthy();
    const capacityCallsAfter = api.calls.filter((call) => call.method === "capacity");
    expect(
      capacityCallsAfter.some(
        (call) => (call.args[0] as { database?: string }).database === "fixture_analytics",
      ),
    ).toBe(true);
  });

  it("sorts the slow query table by column", async () => {
    const user = userEvent.setup();
    const api = createFakeObservatoryApi("normal");
    renderWorkspace(api);

    await screen.findByRole("region", { name: "Current status" });
    await user.click(screen.getByRole("button", { name: "Details" }));
    const table = await screen.findByRole("table");
    const firstTemplate = () => within(table).getAllByRole("row")[1]?.textContent ?? "";
    expect(firstTemplate()).toContain("SELECT id, total");

    await user.click(within(table).getByRole("button", { name: "Total" }));
    await waitFor(() => expect(firstTemplate()).toContain("SELECT * FROM invoices"));
  });

  it("composes alert wording from rule and values", async () => {
    const user = userEvent.setup();
    const api = createFakeObservatoryApi("withAlerts");
    renderWorkspace(api);

    await screen.findByRole("region", { name: "Current status" });
    await user.click(screen.getByRole("button", { name: /Alerts/ }));
    expect(await screen.findByText("Connections are almost full")).toBeTruthy();
    expect(screen.getByText(/92% of connections are in use \(threshold 90%\)/)).toBeTruthy();
    expect(screen.getByText("Response is slow")).toBeTruthy();
    expect(screen.getByText(/4\.2 s \(threshold 3 s\)/)).toBeTruthy();
  });

  it("lists recently recovered alerts separately", async () => {
    const user = userEvent.setup();
    const base = createFakeObservatoryApi("withAlerts");
    const resolved = {
      ...fixtureAlerts[1]!,
      id: "fixture-alert-resolved",
      state: "resolved" as const,
      triggeredAt: FIXTURE_NOW - 30 * 60_000,
      resolvedAt: FIXTURE_NOW - 5 * 60_000,
    };
    const api: ObservatoryApi = {
      ...base,
      async overview() {
        const overview = await base.overview();
        return { ...overview, alerts: [...overview.alerts.filter((alert) => alert.id !== resolved.id), resolved] };
      },
    };
    renderWorkspace(api);

    await screen.findByRole("region", { name: "Current status" });
    await user.click(screen.getByRole("button", { name: /^Alerts/ }));
    expect(await screen.findByText("Recently recovered")).toBeTruthy();
    const resolvedSection = screen.getByRole("region", { name: "Recently recovered" });
    expect(within(resolvedSection).getByText("Response is slow")).toBeTruthy();
    expect(within(resolvedSection).getByText(/Recovered /)).toBeTruthy();
  });
});

describe("states", () => {
  it("explains a denied DBX permission without showing error codes", async () => {
    const base = createFakeObservatoryApi("normal");
    const api: ObservatoryApi = {
      ...base,
      async overview() {
        const overview = await base.overview();
        return {
          ...overview,
          connections: [],
          dbxMcp: {
            state: "error" as const,
            path: null,
            version: null,
            lastError: { code: "connection_denied" as const, message: "DBX denied MCP access." },
          },
        };
      },
    };
    renderWorkspace(api);

    expect(await screen.findByText("DBX didn't allow the connection")).toBeTruthy();
    expect(screen.queryByText(/connection_denied/)).toBeNull();
  });

  it("explains how to install DBX when dbx-mcp is missing", async () => {
    const user = userEvent.setup();
    const api = createFakeObservatoryApi("dbxMcpMissing");
    renderWorkspace(api);

    expect(await screen.findByText("dbx-mcp wasn't found")).toBeTruthy();
    expect(screen.getByText(/Install DBX \(the database client\)/)).toBeTruthy();
    expect(screen.getByText("In DBX's settings, turn on MCP and allow Vetta to access connections.")).toBeTruthy();
    expect(screen.queryByText(/dbx_mcp_missing/)).toBeNull();
    expect(screen.getAllByRole("button", { name: "Refresh connections" }).length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: "Open settings" }));
    expect(await screen.findByText("DBX MCP call history")).toBeTruthy();
  });

  it("shows the waiting-for-first-sample state and lets the user sample now", async () => {
    const user = userEvent.setup();
    const api = createFakeObservatoryApi("noData");
    renderWorkspace(api);

    expect(await screen.findByText("Waiting for the first data from Fixture Postgres")).toBeTruthy();
    expect(screen.getByText(/Transactions\/s and queries\/s appear after the second collection/)).toBeTruthy();
    const before = api.calls.filter((call) => call.method === "sampleNow").length;
    await user.click(screen.getAllByRole("button", { name: "Sample now" })[0]!);
    await waitFor(() =>
      expect(api.calls.filter((call) => call.method === "sampleNow").length).toBe(before + 1),
    );
  });

  it("shows the connection failed state with plain-language next steps", async () => {
    const api = createFakeObservatoryApi("connectionFailed");
    renderWorkspace(api);

    expect(await screen.findByText("Couldn't connect to Fixture Postgres")).toBeTruthy();
    expect(screen.getAllByText(/Couldn't connect to this database/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/connection_failed/)).toBeNull();
  });
});

describe("sampling and stale responses", () => {
  it("disables Sample now while a sample is already running", async () => {
    const base = createFakeObservatoryApi("normal");
    let resolveSample!: (value: OverviewResponse) => void;
    const sampleNow = vi.fn(
      () => new Promise<OverviewResponse>((resolve) => { resolveSample = resolve; }),
    );
    const api: ObservatoryApi = { ...base, sampleNow };
    const user = userEvent.setup();
    renderWorkspace(api);

    await screen.findByRole("region", { name: "Current status" });
    await user.click(screen.getByRole("button", { name: "Sample now" }));
    const sampling = await screen.findByRole("button", { name: "Sampling…" });
    expect((sampling as HTMLButtonElement).disabled).toBe(true);
    expect(sampleNow).toHaveBeenCalledTimes(1);

    fireEvent.click(sampling);
    expect(sampleNow).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSample(await base.overview());
    });
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Sample now" }) as HTMLButtonElement).disabled).toBe(false),
    );
  });

  it("drops an old connection's slow-query response after switching connections", async () => {
    const base = createFakeObservatoryApi("normal");
    const resolvers = new Map<string, (value: SlowQueriesResponse) => void>();
    const api: ObservatoryApi = {
      ...base,
      slowQueries(connectionId: string) {
        return new Promise<SlowQueriesResponse>((resolve) => {
          resolvers.set(connectionId, resolve);
        });
      },
    };
    const user = userEvent.setup();
    renderWorkspace(api);

    const rail = await screen.findByRole("complementary", { name: "Connections" });
    await waitFor(() => expect(resolvers.has("fixture-pg")).toBe(true));
    await user.click(within(rail).getByRole("button", { name: /Fixture MySQL/ }));
    await waitFor(() => expect(resolvers.has("fixture-mysql")).toBe(true));

    await act(async () => {
      resolvers.get("fixture-mysql")!(slowResponse("fixture-mysql", "SELECT mysql_latest"));
    });
    expect(await screen.findByText("SELECT mysql_latest")).toBeTruthy();

    await act(async () => {
      resolvers.get("fixture-pg")!(slowResponse("fixture-pg", "SELECT pg_stale"));
    });
    expect(screen.queryByText("SELECT pg_stale")).toBeNull();
    expect(screen.getByText("SELECT mysql_latest")).toBeTruthy();
  });

  it("drops an old time range's series response after switching ranges", async () => {
    const base = createFakeObservatoryApi("normal");
    const requests: Array<{ query: SeriesQuery; resolve: (value: SeriesResponse) => void }> = [];
    const api: ObservatoryApi = {
      ...base,
      series(query: SeriesQuery) {
        return new Promise<SeriesResponse>((resolve) => {
          requests.push({ query, resolve });
        });
      },
    };
    const user = userEvent.setup();
    renderWorkspace(api);

    await screen.findByRole("region", { name: "Current status" });
    await user.click(screen.getByRole("button", { name: "24 hours" }));
    await user.click(screen.getByRole("button", { name: "7 days" }));
    const responseFor = (query: SeriesQuery, value: number): SeriesResponse => ({
      connectionId: query.connectionId,
      metric: query.metric,
      from: query.from,
      to: query.to,
      stepSec: 300,
      points: [{ timestamp: query.to - 1_000, value }],
      gaps: [],
    });
    const seriesRequests = () =>
      requests.filter((entry) => entry.query.metric === "response_ms");
    await waitFor(() =>
      expect(seriesRequests().some((entry) => entry.query.to - entry.query.from === 604_800_000)).toBe(true),
    );
    const sevenDay = seriesRequests().find((entry) => entry.query.to - entry.query.from === 604_800_000)!;
    const oneDay = seriesRequests().find((entry) => entry.query.to - entry.query.from === 86_400_000);
    expect(oneDay).toBeTruthy();

    await act(async () => {
      sevenDay.resolve(responseFor(sevenDay.query, 700));
    });
    expect(await screen.findByText(/Latest 700 ms/)).toBeTruthy();

    await act(async () => {
      oneDay!.resolve(responseFor(oneDay!.query, 999));
    });
    expect(screen.queryByText(/Latest 999 ms/)).toBeNull();
    expect(screen.getByText(/Latest 700 ms/)).toBeTruthy();
  });

  it("polls the local overview every 30s and stops while the page is hidden", async () => {
    const base = createFakeObservatoryApi("normal");
    const overview = vi.fn(() => base.overview());
    const api: ObservatoryApi = { ...base, overview };
    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");
    const clearIntervalSpy = vi.spyOn(globalThis, "clearInterval");
    renderWorkspace(api);

    await screen.findByRole("region", { name: "Current status" });
    const pollCall = setIntervalSpy.mock.calls.find((call) => call[1] === 30_000);
    expect(pollCall).toBeTruthy();
    const tick = pollCall![0] as () => void;
    const before = overview.mock.calls.length;
    await act(async () => {
      tick();
    });
    await waitFor(() => expect(overview.mock.calls.length).toBe(before + 1));

    const original = Object.getOwnPropertyDescriptor(document, "visibilityState");
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    try {
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(clearIntervalSpy).toHaveBeenCalled();
    } finally {
      if (original) Object.defineProperty(document, "visibilityState", original);
      else delete (document as unknown as Record<string, unknown>).visibilityState;
    }
  });
});

describe("settings", () => {
  it("shows estimated DBX MCP history use and updates interval and retention", async () => {
    const user = userEvent.setup();
    const { api, updateCalls } = createSettingsBackedApi(fixtureSettings, "normal");
    renderWorkspace(api);

    await screen.findByRole("region", { name: "Current status" });
    await user.click(screen.getByRole("button", { name: "Settings" }));
    expect(await screen.findByText("DBX MCP call history")).toBeTruthy();
    expect(screen.getByText("About 1,152 calls per day")).toBeTruthy();
    expect(screen.getByText(/Settings → Data/)).toBeTruthy();

    const retention = screen.getByRole("spinbutton", { name: "Keep history" });
    await user.clear(retention);
    await user.type(retention, "14");
    fireEvent.blur(retention);
    await waitFor(() =>
      expect(updateCalls.some((update) => update.retentionDays === 14)).toBe(true),
    );

    // Advanced section is collapsed until opened.
    expect(screen.queryByRole("textbox", { name: "dbx-mcp path" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Show" }));
    const pathInput = await screen.findByRole("textbox", { name: "dbx-mcp path" });
    await user.type(pathInput, "/custom/bin/dbx-mcp");
    fireEvent.blur(pathInput);
    await waitFor(() =>
      expect(
        updateCalls.some((update) => update.dbxMcpPath === "/custom/bin/dbx-mcp"),
      ).toBe(true),
    );
  });

  it("renders Chinese copy when the host language is Chinese", async () => {
    setTestLocale("zh");
    const api = createFakeObservatoryApi("normal");
    renderWorkspace(api);

    expect(await screen.findByRole("region", { name: "当前状态" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "概况" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "立即采集" })).toBeTruthy();
  });
});
