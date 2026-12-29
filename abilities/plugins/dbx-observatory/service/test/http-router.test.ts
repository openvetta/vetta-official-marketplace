import { once } from "node:events";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SETTINGS,
  type AlertsResponse,
  type BlockingResponse,
  type CapacityQuery,
  type CapacityResponse,
  type ConnectionsResponse,
  type HealthResponse,
  type OverviewResponse,
  type SeriesQuery,
  type SettingsResponse,
  type SettingsUpdate,
} from "../src/contract";
import { DbxMcpError } from "../src/dbx-mcp-client";
import { createDbxHttpServer } from "../src/http-router";
import type { ObservatoryBackend } from "../src/observatory-service";
import { ServiceFailureError } from "../src/service-error";

function emptyOverview(): OverviewResponse {
  return {
    generatedAt: 1,
    connections: [],
    latestSamples: {},
    alerts: [],
    dbxMcp: { state: "ready", path: "/fixture/dbx-mcp", version: "0.0.0", lastError: null },
    sampling: { intervalSec: 300, lastRoundAt: null, nextRoundAt: null },
    limitations: {},
    replication: {},
  };
}

function createBackend(overrides: Partial<ObservatoryBackend> = {}): ObservatoryBackend {
  const backend: ObservatoryBackend = {
    health: (): HealthResponse => ({
      ok: true,
      service: "dbx-observatory",
      version: "0.1.0",
      dbxMcp: { state: "not_started", path: null, version: null, lastError: null },
    }),
    connections: async (): Promise<ConnectionsResponse> => ({
      connections: [],
      fetchedAt: 1,
      source: "cache",
      dbxMcp: { state: "ready", path: "/fixture/dbx-mcp", version: "0.0.0", lastError: null },
    }),
    overview: () => emptyOverview(),
    series: async (query: SeriesQuery) => ({
      connectionId: query.connectionId,
      metric: query.metric,
      from: query.from,
      to: query.to,
      stepSec: query.stepSec ?? 300,
      points: [],
      gaps: [],
    }),
    slowQueries: async (connectionId) => ({ connectionId, capturedAt: null, entries: [], limitations: [] }),
    capacity: async (query: CapacityQuery): Promise<CapacityResponse> => ({
      connectionId: query.connectionId,
      capturedAt: null,
      databases: [],
      totalSizeBytes: null,
      tablesDatabase: query.database ?? null,
      tables: [],
      limitations: [],
    }),
    blocking: async (connectionId): Promise<BlockingResponse> => ({
      connectionId,
      capturedAt: null,
      entries: [],
      limitations: [],
    }),
    alerts: (): AlertsResponse => ({ generatedAt: 1, alerts: [] }),
    settings: (): SettingsResponse => ({ settings: DEFAULT_SETTINGS, estimatedDailyCalls: 0 }),
    updateSettings: async (update: SettingsUpdate) => ({
      settings: { ...DEFAULT_SETTINGS, ...update } as typeof DEFAULT_SETTINGS,
      estimatedDailyCalls: 0,
    }),
    sampleNow: async () => emptyOverview(),
    close: async () => undefined,
    ...overrides,
  };
  return backend;
}

interface Transport {
  url: string;
  port: number;
  close(): Promise<void>;
}

const transports: Transport[] = [];
afterEach(async () => {
  while (transports.length) await transports.pop()!.close();
});

async function start(backend: ObservatoryBackend, token = "test-token"): Promise<Transport> {
  const server = createDbxHttpServer(backend, token);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  const transport: Transport = {
    url: `http://127.0.0.1:${port}`,
    port,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
  transports.push(transport);
  return transport;
}

function call(
  transport: Transport,
  options: { method?: string; path: string; token?: string | null; headers?: Record<string, string>; body?: string },
): Promise<{ status: number; json: unknown }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { ...options.headers };
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    const request = httpRequest(
      {
        hostname: "127.0.0.1",
        port: transport.port,
        method: options.method ?? "GET",
        path: options.path,
        headers,
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
        response.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          resolve({ status: response.statusCode ?? 0, json: text ? JSON.parse(text) : null });
        });
      },
    );
    request.on("error", reject);
    if (options.body !== undefined) request.write(options.body);
    request.end();
  });
}

describe("dbx HTTP router", () => {
  it("requires auth for every route and rejects non-local Host headers", async () => {
    const app = await start(createBackend());
    expect((await call(app, { path: "/health" })).status).toBe(401);
    expect((await call(app, { path: "/health", token: "wrong" })).status).toBe(401);
    expect((await call(app, { path: "/api/v1/connections" })).status).toBe(401);
    const health = await call(app, { path: "/health", token: "test-token" });
    expect(health.status).toBe(200);
    expect(health.json).toMatchObject({ ok: true, service: "dbx-observatory" });

    const badHost = await call(app, {
      path: "/health",
      token: "test-token",
      headers: { Host: "evil.example" },
    });
    expect(badHost.status).toBe(403);
    expect(badHost.json).toMatchObject({ error: { code: "invalid_request" } });
  });

  it("strictly validates query parameters and routes every GET endpoint", async () => {
    const calls: string[] = [];
    const backend = createBackend({
      connections: async () => {
        calls.push("connections");
        return {
          connections: [],
          fetchedAt: 1,
          source: "cache",
          dbxMcp: { state: "ready", path: null, version: null, lastError: null },
        };
      },
      overview: () => {
        calls.push("overview");
        return emptyOverview();
      },
      series: async (query) => {
        calls.push(`series:${query.connectionId}:${query.metric}`);
        return { connectionId: query.connectionId, metric: query.metric, from: query.from, to: query.to, stepSec: 60, points: [], gaps: [] };
      },
      slowQueries: async (id) => {
        calls.push(`slow:${id}`);
        return { connectionId: id, capturedAt: null, entries: [], limitations: [] };
      },
      capacity: async (query) => {
        calls.push(`capacity:${query.connectionId}:${query.database ?? ""}`);
        return {
          connectionId: query.connectionId,
          capturedAt: null,
          databases: [],
          totalSizeBytes: null,
          tablesDatabase: query.database ?? null,
          tables: [],
          limitations: [],
        };
      },
      blocking: async (id) => {
        calls.push(`blocking:${id}`);
        return { connectionId: id, capturedAt: null, entries: [], limitations: [] };
      },
      alerts: () => {
        calls.push("alerts");
        return { generatedAt: 1, alerts: [] };
      },
      settings: () => {
        calls.push("settings");
        return { settings: DEFAULT_SETTINGS, estimatedDailyCalls: 0 };
      },
    });
    const app = await start(backend);
    const token = "test-token";
    const paths = [
      ["/api/v1/connections?refresh=1", "connections"],
      ["/api/v1/overview", "overview"],
      ["/api/v1/series?connectionId=pg&metric=qps&from=1&to=2&stepSec=60", "series:pg:qps"],
      ["/api/v1/slow-queries?connectionId=pg", "slow:pg"],
      ["/api/v1/capacity?connectionId=pg", "capacity:pg:"],
      ["/api/v1/capacity?connectionId=pg&database=app", "capacity:pg:app"],
      ["/api/v1/blocking?connectionId=pg", "blocking:pg"],
      ["/api/v1/alerts", "alerts"],
      ["/api/v1/settings", "settings"],
    ] as const;
    for (const [path, expected] of paths) {
      const response = await call(app, { path, token });
      expect(response.status).toBe(200);
      expect(calls.at(-1)).toBe(expected);
    }

    const badQueries = [
      "/api/v1/overview?extra=1",
      "/api/v1/connections?refresh=maybe",
      "/api/v1/series?connectionId=pg&metric=qps&from=1",
      "/api/v1/series?connectionId=pg&metric=nope&from=1&to=2",
      "/api/v1/series?connectionId=pg&metric=qps&from=2&to=2",
      "/api/v1/series?connectionId=pg&metric=qps&from=1&to=2&stepSec=0",
      "/api/v1/slow-queries",
      "/api/v1/capacity?connectionId=pg&database=",
      "/api/v1/blocking",
    ];
    for (const path of badQueries) {
      const response = await call(app, { path, token });
      expect(response.status, path).toBe(400);
      expect(response.json).toMatchObject({ error: { code: "invalid_request" } });
    }
    expect((await call(app, { path: "/api/v1/unknown", token })).status).toBe(404);
  });

  it("validates PUT/POST bodies and enforces the body size limit", async () => {
    const updates: SettingsUpdate[] = [];
    const samples: unknown[] = [];
    const backend = createBackend({
      updateSettings: async (update) => {
        updates.push(update);
        return { settings: DEFAULT_SETTINGS, estimatedDailyCalls: 0 };
      },
      sampleNow: async (request) => {
        samples.push(request);
        return emptyOverview();
      },
    });
    const app = await start(backend);
    const token = "test-token";
    expect((await call(app, { method: "PUT", path: "/api/v1/settings", token, body: "{" })).status).toBe(400);
    expect((await call(app, { method: "PUT", path: "/api/v1/settings", token, body: "[]" })).status).toBe(400);
    const huge = JSON.stringify({ dbxMcpPath: "x".repeat(70_000) });
    expect((await call(app, { method: "PUT", path: "/api/v1/settings", token, body: huge })).status).toBe(413);
    const updated = await call(app, {
      method: "PUT",
      path: "/api/v1/settings",
      token,
      body: JSON.stringify({ sampleIntervalSec: 600 }),
    });
    expect(updated.status).toBe(200);
    expect(updates).toEqual([{ sampleIntervalSec: 600 }]);

    expect((await call(app, { method: "POST", path: "/api/v1/sample", token, body: "{bad" })).status).toBe(400);
    expect((await call(app, { method: "POST", path: "/api/v1/sample", token, body: '{"extra":1}' })).status).toBe(400);
    expect((await call(app, { method: "POST", path: "/api/v1/sample", token, body: '{"connectionId":""}' })).status).toBe(400);
    const sampled = await call(app, {
      method: "POST",
      path: "/api/v1/sample",
      token,
      body: JSON.stringify({ connectionId: "pg" }),
    });
    expect(sampled.status).toBe(200);
    expect(samples).toEqual([{ connectionId: "pg" }]);
    const emptySample = await call(app, { method: "POST", path: "/api/v1/sample", token });
    expect(emptySample.status).toBe(200);
    expect(samples.at(-1)).toEqual({});
  });

  it("maps backend failures to stable HTTP statuses", async () => {
    const backend = createBackend({
      series: async () => {
        throw new ServiceFailureError("invalid_request", "bad series");
      },
      slowQueries: async () => {
        throw new DbxMcpError("dbx_mcp_missing", "dbx-mcp was not found.");
      },
    });
    const app = await start(backend);
    const token = "test-token";
    const series = await call(app, { path: "/api/v1/series?connectionId=pg&metric=qps&from=1&to=2", token });
    expect(series.status).toBe(400);
    const slow = await call(app, { path: "/api/v1/slow-queries?connectionId=pg", token });
    expect(slow.status).toBe(503);
    expect(slow.json).toMatchObject({ error: { code: "dbx_mcp_missing" } });
  });
});
