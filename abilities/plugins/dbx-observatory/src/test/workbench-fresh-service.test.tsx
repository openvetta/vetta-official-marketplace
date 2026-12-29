import { cleanup, render, screen } from "@testing-library/react";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DbxMcpClient } from "../../service/src/dbx-mcp-client";
import { ObservatoryService, type ConnectionsClient } from "../../service/src/observatory-service";
import { createFakeCollector } from "../../service/test/helpers/fake-collector";
import type { ObservatoryApi } from "../domain/observatory-client";
import { TestWorkspace, createTestHost } from "./test-host";
import { useTestTranslation } from "./translation";

vi.mock("@vetta-org/plugin-sdk", async (original) => {
  const actual = await original<typeof import("@vetta-org/plugin-sdk")>();
  return { ...actual, useTranslation: () => useTestTranslation() };
});

// jsdom has no layout, which the host's Switch and dropdown components observe.
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
Element.prototype.scrollIntoView = () => {};
Element.prototype.hasPointerCapture = () => false;

// jsdom swaps the global URL class, which node's fileURLToPath rejects; resolve with path instead.
const FAKE_DBX_MCP = resolve(dirname(fileURLToPath(import.meta.url)), "../../service/test/fixtures/fake-dbx-mcp.mjs");

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  cleanup();
  while (cleanups.length > 0) await cleanups.pop()!();
});

/**
 * The real host-node service on a brand-new data directory, wired to the fake dbx-mcp
 * fixture instead of a DBX installation. Nothing here touches a real database or DBX.
 */
async function startFreshService(): Promise<ObservatoryService> {
  const dir = await mkdtemp(join(tmpdir(), "dbx-observatory-fresh-"));
  const service = new ObservatoryService({
    dataDir: dir,
    version: "0.1.0",
    collector: createFakeCollector(),
    createClient: () =>
      new DbxMcpClient({
        locate: () => ({ path: process.execPath, version: "0.0.0" }),
        args: [FAKE_DBX_MCP, "--stdio"],
        env: { FAKE_DBX_MODE: "normal" },
        initializeTimeoutMs: 5_000,
        requestTimeoutMs: 5_000,
        closeGraceMs: 200,
      }) as unknown as ConnectionsClient,
    samplerOptions: { startupStaggerMs: 0 },
  });
  cleanups.push(async () => {
    await service.close();
    await rm(dir, { recursive: true, force: true });
  });
  await service.start();
  return service;
}

function apiOverService(service: ObservatoryService): ObservatoryApi {
  return {
    connections: (refresh = false) => service.connections({ refresh }),
    overview: async () => service.overview(),
    series: (query) => service.series(query),
    slowQueries: (connectionId) => service.slowQueries(connectionId),
    capacity: (query) => service.capacity(query),
    blocking: (connectionId) => service.blocking(connectionId),
    alerts: async () => service.alerts(),
    getSettings: async () => service.settings(),
    updateSettings: (update) => service.updateSettings(update),
    sampleNow: (request = {}) => service.sampleNow(request),
  };
}

describe("workbench against a fresh service data directory", () => {
  it("starts in not_started and the first open reads the DBX connections", async () => {
    const service = await startFreshService();
    const before = service.overview();
    expect(before.dbxMcp.state).toBe("not_started");
    expect(before.connections).toEqual([]);

    const host = createTestHost();
    render(<TestWorkspace host={host} api={apiOverService(service)} />);

    expect(await screen.findByText("Reading the connection list")).toBeTruthy();
    expect(screen.queryByText("No connections found in DBX")).toBeNull();

    // Waiting for dbx-mcp to start and answer is the slowest step; keep a generous timeout.
    expect(
      await screen.findByText("No connections are turned on", undefined, { timeout: 15_000 }),
    ).toBeTruthy();
    expect(screen.queryByText("No connections found in DBX")).toBeNull();

    const after = service.overview();
    expect(after.dbxMcp.state).toBe("ready");
    expect(after.connections.map((connection) => connection.id)).toEqual([
      "fixture-postgres",
      "fixture-redis",
      "fixture-mariadb",
    ]);
    // The rail now lists the DBX connections instead of claiming DBX is empty.
    const rail = screen.getByRole("complementary", { name: "Connections" });
    expect(rail.textContent).toContain("Fixture Postgres");
    expect(rail.textContent).toContain("Fixture MariaDB");
  }, 30_000);
});
