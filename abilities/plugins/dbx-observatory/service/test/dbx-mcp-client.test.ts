import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  DbxMcpClient,
  DbxMcpError,
  extractDbxErrorCode,
  mapDbxToolError,
  sanitizeErrorMessage,
  type DbxMcpClientOptions,
} from "../src/dbx-mcp-client";
import { normalizeEngine } from "../src/contract";

const fixture = fileURLToPath(new URL("./fixtures/fake-dbx-mcp.mjs", import.meta.url));
const clients: DbxMcpClient[] = [];

function createClient(mode: string, env: Record<string, string> = {}, overrides: Partial<DbxMcpClientOptions> = {}): DbxMcpClient {
  const client = new DbxMcpClient({
    binary: { path: process.execPath, version: "0.0.0" },
    args: [fixture, "--stdio"],
    env: { FAKE_DBX_MODE: mode, ...env },
    initializeTimeoutMs: 2_000,
    requestTimeoutMs: 1_000,
    closeGraceMs: 200,
    restartBackoffBaseMs: 40,
    restartBackoffMaxMs: 120,
    ...overrides,
  });
  clients.push(client);
  return client;
}

afterEach(async () => {
  while (clients.length > 0) await clients.pop()?.close();
});

describe("DbxMcpClient", () => {
  it("lists connections and normalizes the structuredContent shape", async () => {
    const client = createClient("normal");
    const connections = await client.listConnections();
    expect(connections).toHaveLength(3);
    expect(connections[0]).toEqual({
      id: "fixture-postgres",
      name: "Fixture Postgres",
      dbType: "postgres",
      host: "pg.fixture.invalid",
      port: 5432,
      database: "fixture_app",
      groupPath: ["Fixtures", "Primary"],
      note: "test only",
    });
    expect(normalizeEngine(connections[0]!.dbType)).toBe("postgres");
    expect(normalizeEngine(connections[1]!.dbType)).toBeNull();
    expect(normalizeEngine(connections[2]!.dbType)).toBe("mariadb");
  });

  it("returns query results and matches concurrent requests by id", async () => {
    const client = createClient("delayed");
    const [slow, fast] = await Promise.all([
      client.query("fixture-postgres", "SELECT 'slow'"),
      client.query("fixture-postgres", "SELECT 'fast'"),
    ]);
    expect(slow).toEqual({
      columns: ["tag", "value"],
      rows: [["slow", 1]],
      execution_time_ms: 120,
      truncated: false,
    });
    expect(fast).toEqual({
      columns: ["tag", "value"],
      rows: [["fast", 2]],
      execution_time_ms: 20,
      truncated: false,
    });
  });

  it("maps DBX policy denials to connection_denied without leaking credentials", async () => {
    const client = createClient("deny", { FAKE_DBX_DENY_CODE: "CONNECTION_OUT_OF_SCOPE" });
    let caught: unknown;
    try {
      await client.query("fixture-postgres", "SELECT 1");
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(DbxMcpError);
    const error = caught as DbxMcpError;
    expect(error.code).toBe("connection_denied");
    expect(error.upstreamCode).toBe("CONNECTION_OUT_OF_SCOPE");
    expect(error.message).not.toContain("supersecret");
    expect(error.message).not.toContain("hunter2");
    expect(error.message).toContain("***@");
  });

  it("maps READ_ONLY_QUERY_REJECTED and DBX_NOT_RUNNING", async () => {
    const readonlyClient = createClient("deny", { FAKE_DBX_DENY_CODE: "READ_ONLY_QUERY_REJECTED" });
    await expect(readonlyClient.query("fixture-postgres", "DELETE FROM t")).rejects.toMatchObject({
      code: "connection_denied",
      upstreamCode: "READ_ONLY_QUERY_REJECTED",
    });

    const listClient = createClient("list-error");
    await expect(listClient.listConnections()).rejects.toMatchObject({
      code: "dbx_mcp_failed",
      upstreamCode: "DBX_NOT_RUNNING",
    });
  });

  it("times out a query that never answers", async () => {
    const client = createClient("timeout", {}, { requestTimeoutMs: 120 });
    await expect(client.query("fixture-postgres", "SELECT 1")).rejects.toMatchObject({
      code: "query_failed",
    });
  });

  it("restarts the child with backoff after it exits unexpectedly", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dbx-observatory-test-"));
    try {
      const marker = join(dir, "crashed");
      const client = createClient("crash-once", { FAKE_DBX_MARKER: marker });
      await expect(client.query("fixture-postgres", "SELECT 1")).rejects.toMatchObject({
        code: "dbx_mcp_failed",
      });
      expect(client.getStatus().state).toBe("error");
      const startedAt = Date.now();
      const result = await client.query("fixture-postgres", "SELECT 1");
      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(25);
      expect(result.rows).toEqual([[1, "1"]]);
      expect(client.getStatus().state).toBe("ready");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("re-locates dbx-mcp after an unexpected exit when no test binary is pinned", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dbx-observatory-test-"));
    try {
      const marker = join(dir, "crashed");
      let locateCalls = 0;
      const client = new DbxMcpClient({
        locate: () => {
          locateCalls += 1;
          return { path: process.execPath, version: "0.0.0" };
        },
        args: [fixture, "--stdio"],
        env: { FAKE_DBX_MODE: "crash-once", FAKE_DBX_MARKER: marker },
        initializeTimeoutMs: 2_000,
        requestTimeoutMs: 1_000,
        closeGraceMs: 200,
        restartBackoffBaseMs: 20,
        restartBackoffMaxMs: 80,
      });
      clients.push(client);
      await expect(client.query("fixture-postgres", "SELECT 1")).rejects.toMatchObject({ code: "dbx_mcp_failed" });
      expect(locateCalls).toBe(1);
      await expect(client.query("fixture-postgres", "SELECT 1")).resolves.toMatchObject({ rows: [[1, "1"]] });
      expect(locateCalls).toBe(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("re-locates dbx-mcp after a failed start", async () => {
    let locateCalls = 0;
    const missing = join(tmpdir(), `missing-dbx-mcp-${process.pid}-${Date.now()}`);
    const client = new DbxMcpClient({
      locate: () => {
        locateCalls += 1;
        return { path: missing, version: "0.0.0" };
      },
      initializeTimeoutMs: 500,
      requestTimeoutMs: 500,
      closeGraceMs: 100,
      restartBackoffBaseMs: 10,
      restartBackoffMaxMs: 40,
    });
    clients.push(client);
    await expect(client.query("fixture-postgres", "SELECT 1")).rejects.toMatchObject({ code: "dbx_mcp_failed" });
    expect(locateCalls).toBe(1);
    await expect(client.query("fixture-postgres", "SELECT 1")).rejects.toMatchObject({ code: "dbx_mcp_failed" });
    expect(locateCalls).toBe(2);
  });

  it("rejects pending work and kills the child on close", async () => {
    const client = createClient("timeout", {}, { requestTimeoutMs: 5_000 });
    const pending = client.query("fixture-postgres", "SELECT 1");
    const rejected = expect(pending).rejects.toMatchObject({ code: "dbx_mcp_failed" });
    await new Promise((resolve) => setTimeout(resolve, 80));
    await client.close();
    await rejected;
    expect(client.getStatus().state).toBe("closed");
    await expect(client.query("fixture-postgres", "SELECT 1")).rejects.toMatchObject({
      code: "dbx_mcp_failed",
    });
    await client.close();
  });

  it("sanitizes connection strings, passwords and bearer tokens in error text", () => {
    const text = sanitizeErrorMessage(
      "connect mysql://user:pa55@host/db failed; password=secret; Authorization: Bearer abc.def",
    );
    expect(text).not.toContain("pa55");
    expect(text).not.toContain("secret");
    expect(text).not.toContain("abc.def");
    expect(text).toContain("mysql://***@host/db");
    expect(text).toContain("password=***");
    expect(text).toContain("Bearer ***");
  });

  it("extracts and maps upstream codes", () => {
    expect(extractDbxErrorCode("Error [SECRET_KEY_UNAVAILABLE]: missing key")).toBe("SECRET_KEY_UNAVAILABLE");
    const mapped = mapDbxToolError("Error [KEYRING_ACCESS_FAILED]: denied", "query_failed", "dbx_query");
    expect(mapped.code).toBe("dbx_mcp_failed");
    expect(mapped.upstreamCode).toBe("KEYRING_ACCESS_FAILED");
    const connection = mapDbxToolError("dial tcp: connection refused", "query_failed", "dbx_query");
    expect(connection.code).toBe("connection_failed");
  });
});
