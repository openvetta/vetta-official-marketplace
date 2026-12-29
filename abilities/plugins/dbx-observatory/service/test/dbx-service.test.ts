import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DbxConnection, StatementResult } from "../src/contract";
import { DbxService, type DbxClient } from "../src/dbx-service";
import { createDbxHttpServer } from "../src/http-router";
import { DbxError } from "../src/service-error";

const connection = (overrides: Partial<DbxConnection> = {}): DbxConnection => ({
  id: "pg", name: "Shop", dbType: "postgres", host: "db.invalid", port: 5432, database: "shop", groupPath: [], ...overrides,
});
const statement: StatementResult = { columns: [], rows: [], affectedRows: 2, executionMs: 1, truncated: false, error: null };

function fakeClient(connections = [connection()]) {
  return {
    getStatus: vi.fn(() => ({ state: "ready" as const, path: "/fixture/dbx-mcp", version: "1", lastError: null })),
    listConnections: vi.fn(async () => connections),
    query: vi.fn(async () => statement),
    execute: vi.fn(async () => [statement]),
    explain: vi.fn(async () => ({ fullScan: false, nodes: [], warnings: [] })),
    listDatabases: vi.fn(async () => ["a", "b"]),
    listTables: vi.fn(async () => [{ name: "orders", type: "BASE TABLE", comment: null }]),
    describeTables: vi.fn(async () => []),
    searchSchema: vi.fn(async () => []),
    close: vi.fn(async () => undefined),
  } satisfies DbxClient;
}

let dataDir: string;
const cleanups: Array<() => void> = [];
beforeEach(() => { dataDir = mkdtempSync(join(tmpdir(), "dbx-service-")); });
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
  rmSync(dataDir, { recursive: true, force: true });
});

async function start(client = fakeClient()) {
  const service = new DbxService({ dataDir, createClient: () => client });
  const server = createDbxHttpServer(service, "token");
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  cleanups.push(() => { server.closeAllConnections(); server.close(); });
  const { port } = server.address() as AddressInfo;
  const call = async (method: string, path: string, body?: unknown, token = "token") => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as any };
  };
  return { client, call, port };
}

describe("HTTP access", () => {
  it("needs the service token and a local host name", async () => {
    const { client, call, port } = await start();
    expect((await call("POST", "/api/v2/execute", { connectionId: "pg", sql: "x" }, "wrong")).status).toBe(401);
    const status = await new Promise<number>((resolve, reject) => {
      const request = httpRequest(
        { port, host: "127.0.0.1", path: "/health", headers: { host: "evil.example", authorization: "Bearer token" } },
        (response) => { response.resume(); resolve(response.statusCode ?? 0); },
      );
      request.on("error", reject);
      request.end();
    });
    expect(status).toBe(403);
    expect(client.execute).not.toHaveBeenCalled();
  });

  it("rejects incomplete requests before they reach DBX", async () => {
    const { client, call } = await start();
    for (const body of [{ sql: "select 1" }, { connectionId: "pg" }, { connectionId: "pg", sql: " " }, { connectionId: "pg", sql: "x", maxRows: 5000 }]) {
      expect((await call("POST", "/api/v2/query", body)).status).toBe(400);
    }
    expect(client.query).not.toHaveBeenCalled();
  });

  it("passes failures through with their code", async () => {
    const client = fakeClient();
    client.execute.mockRejectedValue(new DbxError("write_outcome_unknown", "no answer"));
    const { call } = await start(client);
    const response = await call("POST", "/api/v2/execute", { connectionId: "pg", sql: "x" });
    expect(response).toEqual({ status: 504, body: { error: { code: "write_outcome_unknown", message: "no answer" } } });
  });
});

describe("DBX access", () => {
  it("runs writes exactly as sent", async () => {
    const { client, call } = await start();
    const response = await call("POST", "/api/v2/execute", { connectionId: "pg", sql: "UPDATE t SET a=1 WHERE id=1", database: "shop" });
    expect(response.body).toEqual({ statements: [statement] });
    expect(client.execute).toHaveBeenCalledWith({ connectionId: "pg", sql: "UPDATE t SET a=1 WHERE id=1", database: "shop", timeoutSec: 60 });
  });

  it("reads the connection list once unless asked to refresh", async () => {
    const { client, call } = await start();
    await call("POST", "/api/v2/connections", {});
    await call("POST", "/api/v2/connections", {});
    expect(client.listConnections).toHaveBeenCalledTimes(1);
    await call("POST", "/api/v2/connections", { refresh: true });
    expect(client.listConnections).toHaveBeenCalledTimes(2);
  });

  it("offers databases when the connection has no default one", async () => {
    const { call } = await start(fakeClient([connection({ database: null })]));
    expect((await call("POST", "/api/v2/schema", { connectionId: "pg" })).body).toEqual({ kind: "databases", databases: ["a", "b"] });
    expect((await call("POST", "/api/v2/schema", { connectionId: "pg", database: "a" })).body.kind).toBe("tables");
  });
});

describe("settings", () => {
  it("saves which connections run without asking and rejects unknown fields", async () => {
    const { call } = await start();
    expect((await call("PUT", "/api/v2/settings", { autoRunConnectionIds: ["pg", "pg"] })).body.autoRunConnectionIds).toEqual(["pg"]);
    expect((await call("PUT", "/api/v2/settings", { autorun: true })).status).toBe(400);
    expect(JSON.parse(readFileSync(join(dataDir, "settings.json"), "utf8"))).toEqual({ dbxMcpPath: null, autoRunConnectionIds: ["pg"] });
  });

  it("keeps the dbx-mcp path from version 0.1, asks before every write, and drops the old history", () => {
    writeFileSync(join(dataDir, "settings.json"), JSON.stringify({ dbxMcpPath: "/opt/dbx-mcp", connections: { pg: { enabled: true } } }));
    mkdirSync(join(dataDir, "history"));
    writeFileSync(join(dataDir, "connections.json"), "{}");
    const createClient = vi.fn(() => fakeClient());
    const service = new DbxService({ dataDir, createClient });
    expect(createClient).toHaveBeenCalledWith("/opt/dbx-mcp");
    expect(service.settings()).toEqual({ dbxMcpPath: "/opt/dbx-mcp", autoRunConnectionIds: [] });
    expect(existsSync(join(dataDir, "history"))).toBe(false);
    expect(existsSync(join(dataDir, "connections.json"))).toBe(false);
  });

  it("falls back to asking when the settings file is damaged", () => {
    writeFileSync(join(dataDir, "settings.json"), "{oops");
    expect(new DbxService({ dataDir, createClient: () => fakeClient() }).settings().autoRunConnectionIds).toEqual([]);
  });
});
