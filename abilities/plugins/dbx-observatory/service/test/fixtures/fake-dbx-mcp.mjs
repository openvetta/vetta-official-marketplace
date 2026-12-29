#!/usr/bin/env node
// Minimal fake dbx-mcp used by the client unit tests. It speaks newline-delimited JSON-RPC
// over stdio and never touches a real DBX installation or database.
import { existsSync, writeFileSync } from "node:fs";

const mode = process.env.FAKE_DBX_MODE ?? "normal";

const CONNECTIONS = [
  {
    id: "fixture-postgres",
    name: "Fixture Postgres",
    db_type: "postgres",
    host: "pg.fixture.invalid",
    port: 5432,
    database: "fixture_app",
    group_path: ["Fixtures", "Primary"],
    note: "test only",
  },
  {
    id: "fixture-redis",
    name: "Fixture Redis",
    db_type: "redis",
    host: "redis.fixture.invalid",
    port: 6379,
    database: "",
    group_path: [],
    note: "",
  },
  {
    id: "fixture-mariadb",
    name: "Fixture MariaDB",
    db_type: "mariadb",
    host: "maria.fixture.invalid",
    port: 3306,
    database: "fixture_shop",
    group_path: [],
    note: "",
  },
];

let buffer = "";

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function reply(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function fail(id, code, message) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

function toolResult(id, payload, isError = false) {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload);
  reply(id, {
    content: [{ type: "text", text }],
    structuredContent: isError ? undefined : payload,
    isError,
  });
}

function handle(message) {
  if (!message || typeof message !== "object") return;
  if (message.method === "initialize") {
    reply(message.id, {
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "fake-dbx-mcp", version: "0.0.0" },
    });
    return;
  }
  if (message.method === "notifications/initialized") return;
  if (message.method !== "tools/call") {
    if (message.id !== undefined) fail(message.id, -32601, "Method not implemented");
    return;
  }
  const name = message.params?.name;
  const args = message.params?.arguments ?? {};
  if (name === "dbx_list_connections") {
    if (mode === "list-error") {
      toolResult(message.id, "Error [DBX_NOT_RUNNING]: DBX desktop is not running", true);
      return;
    }
    toolResult(message.id, { connections: CONNECTIONS });
    return;
  }
  if (name === "dbx_query") {
    if (mode === "timeout") return;
    if (mode === "deny") {
      const code = process.env.FAKE_DBX_DENY_CODE ?? "CONNECTION_OUT_OF_SCOPE";
      toolResult(
        message.id,
        `Error [${code}]: postgres://admin:supersecret@db.fixture.invalid/app password=hunter2`,
        true,
      );
      return;
    }
    if (mode === "crash-once") {
      const marker = process.env.FAKE_DBX_MARKER;
      if (marker && !existsSync(marker)) {
        writeFileSync(marker, "crashed\n");
        process.exit(1);
      }
    }
    if (mode === "delayed") {
      const slow = String(args.sql ?? "").includes("slow");
      setTimeout(() => {
        toolResult(message.id, {
          result: {
            columns: ["tag", "value"],
            rows: [[slow ? "slow" : "fast", slow ? 1 : 2]],
            execution_time_ms: slow ? 120 : 20,
            truncated: false,
          },
        });
      }, slow ? 150 : 20);
      return;
    }
    toolResult(message.id, {
      result: {
        columns: ["ok", "value"],
        rows: [[1, "1"]],
        execution_time_ms: 42.5,
        truncated: false,
      },
    });
    return;
  }
  if (name === "dbx_execute_query") {
    if (mode === "timeout") return;
    if (mode === "exit-on-write") process.exit(1);
    if (mode === "deny") {
      toolResult(message.id, `Error [${process.env.FAKE_DBX_DENY_CODE}]: blocked by DBX`, true);
      return;
    }
    if (mode === "env") {
      const value = process.env.DBX_MCP_ALLOW_WRITES ?? "unset";
      toolResult(message.id, { result: { columns: ["allow_writes"], rows: [[value]], affected_rows: 0, execution_time_ms: 0 } });
      return;
    }
    toolResult(message.id, {
      results: [
        { columns: [], rows: [], affected_rows: 3, execution_time_ms: 2, statement_index: 0 },
        {
          columns: ["Error"],
          rows: [["boom"]],
          execution_error: true,
          error_message: 'relation "nope" does not exist\nSQL text omitted from user-facing error; enable debug',
          statement_index: 1,
        },
      ],
    });
    return;
  }
  toolResult(message.id, `Error [INVALID_ARGUMENTS]: unknown tool ${String(name)}`, true);
}

process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let newline = buffer.indexOf("\n");
  while (newline >= 0) {
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    if (line) {
      try {
        handle(JSON.parse(line));
      } catch {
        // Ignore malformed input in the fixture.
      }
    }
    newline = buffer.indexOf("\n");
  }
});
process.stdin.on("end", () => process.exit(0));
