"use strict";

// src/main.ts
var import_node_path4 = require("node:path");

// src/dbx-mcp-client.ts
var import_node_child_process = require("node:child_process");
var import_node_fs = require("node:fs");
var import_node_os = require("node:os");
var import_node_path = require("node:path");

// src/contract.ts
var PLUGIN_ID = "dbx-observatory";
var SERVICE_VERSION = "0.2.0";
var MAX_ROWS = 1e3;
var DEFAULT_QUERY_TIMEOUT_SEC = 60;
var MAX_QUERY_TIMEOUT_SEC = 240;
var MAX_SQL_CHARS = 1e5;
var MAX_DESCRIBE_TABLES = 20;
var DEFAULT_SETTINGS = { dbxMcpPath: null, autoRunConnectionIds: [] };
var ROUTES = {
  health: { method: "GET", path: "/health" },
  connections: { method: "POST", path: "/api/v2/connections" },
  query: { method: "POST", path: "/api/v2/query" },
  execute: { method: "POST", path: "/api/v2/execute" },
  explain: { method: "POST", path: "/api/v2/explain" },
  schema: { method: "POST", path: "/api/v2/schema" },
  settingsGet: { method: "GET", path: "/api/v2/settings" },
  settingsPut: { method: "PUT", path: "/api/v2/settings" }
};

// src/service-error.ts
var DbxError = class extends Error {
  code;
  upstreamCode;
  constructor(code, message, options = {}) {
    super(message, options.cause === void 0 ? void 0 : { cause: options.cause });
    this.name = "DbxError";
    this.code = code;
    if (options.upstreamCode) this.upstreamCode = options.upstreamCode;
  }
  toFailure() {
    return {
      code: this.code,
      message: this.message,
      ...this.upstreamCode ? { upstreamCode: this.upstreamCode } : {}
    };
  }
};

// src/plan-tree.ts
var record = (value) => value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
var text = (value) => typeof value === "string" && value !== "" ? value : null;
var number = (value) => {
  if (value === null || value === void 0 || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};
var DETAIL_KEYS = ["Index Name", "Index Cond", "Hash Cond", "Merge Cond", "Join Filter", "Filter", "Sort Key", "Group Key"];
function fromPostgres(plan) {
  const details = DETAIL_KEYS.flatMap((key2) => {
    const value = plan[key2];
    if (value === void 0) return [];
    return [`${key2}: ${Array.isArray(value) ? value.join(", ") : String(value)}`];
  });
  return {
    operation: text(plan["Node Type"]) ?? "Unknown",
    relation: text(plan["Relation Name"]),
    detail: details.length > 0 ? details.join(" · ") : null,
    cost: number(plan["Total Cost"]),
    rows: number(plan["Plan Rows"]),
    children: (Array.isArray(plan.Plans) ? plan.Plans : []).map(record).filter((item) => item !== null).map(fromPostgres)
  };
}
function toPlan(value) {
  const raw = record(value);
  const summary = record(raw?.summary);
  const postgres = record(record(Array.isArray(raw?.raw_plan) ? raw.raw_plan[0] : null)?.Plan);
  const flat = (Array.isArray(summary?.nodes) ? summary.nodes : []).flatMap((item) => {
    const node = record(item);
    if (!node) return [];
    return [
      {
        operation: text(node.operation) ?? "Unknown",
        relation: text(node.relation),
        detail: text(node.detail),
        cost: number(node.estimated_cost ?? node.cost),
        rows: number(node.estimated_rows ?? node.rows),
        children: []
      }
    ];
  });
  return {
    fullScan: summary?.has_full_scan === true,
    nodes: postgres ? [fromPostgres(postgres)] : flat,
    warnings: (Array.isArray(raw?.warnings) ? raw.warnings : []).filter((item) => typeof item === "string")
  };
}

// src/tool-payloads.ts
var record2 = (value) => value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
var list = (value) => Array.isArray(value) ? value : [];
var text2 = (value) => typeof value === "string" && value !== "" ? value : null;
var count = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};
function toStatement(value) {
  const raw = record2(value);
  if (!raw || !Array.isArray(raw.columns)) return null;
  if (raw.execution_error === true) {
    const message = text2(raw.error_message) ?? "The statement failed.";
    return {
      columns: [],
      rows: [],
      affectedRows: 0,
      executionMs: count(raw.execution_time_ms),
      truncated: false,
      error: message.replace(/\s*SQL text omitted from user-facing error;[^\n]*/u, "").trim()
    };
  }
  const types = list(raw.column_types);
  const columns = raw.columns.map((name, index) => ({ name: String(name), type: text2(types[index]) }));
  return {
    columns,
    rows: list(raw.rows).map((row) => {
      if (Array.isArray(row)) return row;
      const named = record2(row);
      return named ? columns.map((column) => named[column.name] ?? null) : [row];
    }),
    affectedRows: count(raw.affected_rows),
    executionMs: count(raw.execution_time_ms),
    truncated: raw.truncated === true || raw.has_more === true,
    error: null
  };
}
function toStatements(value) {
  const raw = record2(value);
  if (!raw) return [];
  const candidates = Array.isArray(raw.results) ? raw.results : [raw.result ?? raw];
  return candidates.map(toStatement).filter((item) => item !== null);
}
function toTable(value) {
  const raw = record2(value);
  const name = text2(raw?.name);
  return raw && name ? { name, type: text2(raw.type) ?? "TABLE", comment: text2(raw.comment) } : null;
}
function toTables(value) {
  return list(record2(value)?.tables).map(toTable).filter((item) => item !== null);
}
function toTableDetails(value) {
  return list(record2(value)?.tables).flatMap((item) => {
    const table = toTable(item);
    if (!table) return [];
    const columns = list(record2(item)?.columns).flatMap((entry) => {
      const column = record2(entry);
      const name = text2(column?.name);
      if (!column || !name) return [];
      return [
        {
          name,
          type: text2(column.type) ?? "",
          nullable: column.nullable !== false,
          primaryKey: column.key === "PRI",
          defaultValue: text2(column.default),
          comment: text2(column.comment)
        }
      ];
    });
    return [{ ...table, columns }];
  });
}
function toMatches(value) {
  return list(record2(value)?.matches).flatMap((item) => {
    const raw = record2(item);
    const table = text2(raw?.table);
    return raw && table ? [{ table, hit: text2(raw.hit) ?? "", comment: text2(raw.comment) }] : [];
  });
}

// src/dbx-mcp-client.ts
var DEFAULT_INITIALIZE_TIMEOUT_MS = 1e4;
var DEFAULT_REQUEST_TIMEOUT_MS = 3e4;
var DEFAULT_CLOSE_GRACE_MS = 2e3;
var DEFAULT_RESTART_BACKOFF_BASE_MS = 500;
var DEFAULT_RESTART_BACKOFF_MAX_MS = 3e4;
var MAX_ERROR_MESSAGE_CHARS = 500;
function asRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
}
function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function sanitizeErrorMessage(raw) {
  let text3 = raw.replace(/[\u0000-\u001f\u007f]+/gu, " ").replace(/\s+/gu, " ").trim();
  text3 = text3.replace(/\b([a-z][a-z0-9+.-]*:\/\/)([^/\s@]+)@/giu, "$1***@");
  text3 = text3.replace(/(^|\s)([A-Za-z0-9._-]+):([^\s@:/]{1,})@([A-Za-z0-9.-]+)/gu, "$1$2:***@$4");
  text3 = text3.replace(
    /\b(password|passwd|pwd|secret|token|api[_-]?key)\s*([:=])\s*("[^"]*"|'[^']*'|\S+)/giu,
    "$1$2***"
  );
  text3 = text3.replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/giu, "Bearer ***");
  if (text3.length > MAX_ERROR_MESSAGE_CHARS) text3 = `${text3.slice(0, MAX_ERROR_MESSAGE_CHARS - 1)}…`;
  return text3;
}
var READ_ONLY_CODES = /* @__PURE__ */ new Set(["MCP_READ_ONLY", "CONNECTION_READ_ONLY"]);
var DENIED_CODES = /* @__PURE__ */ new Set([
  "CONNECTION_OUT_OF_SCOPE",
  "DATABASE_OUT_OF_SCOPE",
  "TOOL_OUT_OF_SCOPE",
  "TOOL_BLOCKED",
  "PERMISSION_DENIED"
]);
var MCP_FAILED_CODES = /* @__PURE__ */ new Set([
  "DBX_NOT_RUNNING",
  "MCP_POLICY_UNAVAILABLE",
  "SECRET_KEY_UNAVAILABLE",
  "KEYRING_ACCESS_FAILED",
  "DATA_MIGRATION_REQUIRED",
  "CONNECTION_STORE_ERROR",
  "INVALID_ARGUMENTS"
]);
var CONNECTION_FAILED_CODES = /* @__PURE__ */ new Set([
  "CONNECTION_NOT_FOUND",
  "CONNECTION_FAILED",
  "CONNECT_FAILED",
  "CONNECTION_REFUSED",
  "CONNECTION_TIMEOUT",
  "AUTH_FAILED",
  "AUTHENTICATION_FAILED"
]);
var QUERY_FAILED_CODES = /* @__PURE__ */ new Set(["QUERY_FAILED", "QUERY_ERROR", "SYNTAX_ERROR", "SQL_ERROR"]);
function extractDbxErrorCode(text3) {
  const explicit = /\bError\s*\[([A-Z][A-Z0-9_]+)\]/u.exec(text3);
  if (explicit?.[1]) return explicit[1];
  const known = /\b([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\b/gu;
  let match;
  while ((match = known.exec(text3)) !== null) {
    const candidate = match[1];
    if (candidate && (READ_ONLY_CODES.has(candidate) || DENIED_CODES.has(candidate) || MCP_FAILED_CODES.has(candidate) || CONNECTION_FAILED_CODES.has(candidate) || QUERY_FAILED_CODES.has(candidate))) {
      return candidate;
    }
  }
  return null;
}
function mapDbxToolError(text3, defaultCode, toolName) {
  const upstreamCode = extractDbxErrorCode(text3);
  let code = defaultCode;
  if (upstreamCode) {
    if (READ_ONLY_CODES.has(upstreamCode)) code = "read_only";
    else if (upstreamCode === "SQL_BLOCKED") code = "high_risk_blocked";
    else if (upstreamCode === "READ_ONLY_QUERY_REJECTED") code = "not_read_only";
    else if (DENIED_CODES.has(upstreamCode)) code = "connection_denied";
    else if (MCP_FAILED_CODES.has(upstreamCode)) code = "dbx_mcp_failed";
    else if (CONNECTION_FAILED_CODES.has(upstreamCode)) code = "connection_failed";
    else if (QUERY_FAILED_CODES.has(upstreamCode)) code = "query_failed";
  }
  if ((!upstreamCode || upstreamCode === "DBX_TOOL_ERROR") && /\b(connection refused|connection failed|could not connect|failed to connect|authentication failed|access denied for user|no route to host|unknown database)\b/iu.test(text3)) {
    code = "connection_failed";
  }
  const cleaned = text3.replace(/^\s*Error\s*\[[A-Z0-9_]+\]:\s*/u, "").replace(/\s*SQL text omitted from user-facing error;[^\n]*/u, "");
  const reason = sanitizeErrorMessage(cleaned) || `dbx-mcp rejected ${toolName}.`;
  return new DbxError(code, reason, upstreamCode ? { upstreamCode } : {});
}
function expandHome(path, home) {
  if (path === "~") return home;
  if (path.startsWith("~/") || path.startsWith("~\\")) return (0, import_node_path.join)(home, path.slice(2));
  return path;
}
function isExecutableFile(path, platform) {
  try {
    const stat = (0, import_node_fs.statSync)(path);
    if (!stat.isFile()) return false;
    if (platform !== "win32") (0, import_node_fs.accessSync)(path, import_node_fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
function readDbxMcpVersion(binaryPath) {
  const result = (0, import_node_child_process.spawnSync)(binaryPath, ["--version"], {
    encoding: "utf8",
    timeout: 5e3,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"]
  });
  if (result.error || result.status !== 0) return null;
  const output = `${result.stdout ?? ""}
${result.stderr ?? ""}`.trim();
  if (!output) return null;
  const match = /dbx-mcp\s+([^\s]+)/iu.exec(output);
  if (match?.[1]) return match[1];
  return output.split(/\r?\n/u)[0]?.trim() || null;
}
function locateDbxMcp(options = {}) {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const home = options.homeDir ?? env.HOME ?? env.USERPROFILE ?? (0, import_node_os.homedir)();
  const binaryName = platform === "win32" ? "dbx-mcp.exe" : "dbx-mcp";
  const customPath = options.customPath?.trim();
  const candidates = [];
  if (customPath) candidates.push({ path: expandHome(customPath, home), explicit: true });
  candidates.push({ path: (0, import_node_path.join)(home, ".dbx", "bin", binaryName), explicit: false });
  if (platform !== "win32") {
    candidates.push({ path: "/opt/homebrew/bin/dbx-mcp", explicit: false });
    candidates.push({ path: "/usr/local/bin/dbx-mcp", explicit: false });
  }
  for (const rawDir of (env.PATH ?? "").split(import_node_path.delimiter)) {
    const dir = rawDir.trim().replace(/^"|"$/gu, "");
    if (dir) candidates.push({ path: (0, import_node_path.join)(dir, binaryName), explicit: false });
  }
  const seen = /* @__PURE__ */ new Set();
  for (const candidate of candidates) {
    if (seen.has(candidate.path)) continue;
    seen.add(candidate.path);
    if (!isExecutableFile(candidate.path, platform)) {
      if (candidate.explicit) {
        throw new DbxError("dbx_mcp_missing", "The configured dbx-mcp path is not an executable file.");
      }
      continue;
    }
    const version = readDbxMcpVersion(candidate.path);
    if (!version) {
      if (candidate.explicit) {
        throw new DbxError("dbx_mcp_missing", "The configured dbx-mcp did not answer --version.");
      }
      continue;
    }
    return { path: candidate.path, version };
  }
  throw new DbxError(
    "dbx_mcp_missing",
    "dbx-mcp was not found. Install DBX Desktop or set the dbx-mcp path in the plugin settings."
  );
}
function contentText(result) {
  const content = result.content;
  if (!Array.isArray(content)) return "";
  return content.map((item) => {
    const record3 = asRecord(item);
    return record3 && typeof record3.text === "string" ? record3.text : "";
  }).filter(Boolean).join("\n");
}
function normalizeGroupPath(value) {
  if (Array.isArray(value)) {
    return value.filter((entry) => typeof entry === "string" && entry.length > 0);
  }
  if (typeof value === "string" && value.trim()) {
    return value.split("/").map((part) => part.trim()).filter(Boolean);
  }
  return [];
}
function optionalString(value) {
  return typeof value === "string" ? value : null;
}
function optionalNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}
function parseConnectionsPayload(value) {
  if (Array.isArray(value)) return value;
  const record3 = asRecord(value);
  if (!record3) return [];
  if (Array.isArray(record3.connections)) return record3.connections;
  const result = asRecord(record3.result);
  if (result) {
    if (Array.isArray(result.connections)) return result.connections;
    if (Array.isArray(result)) return result;
  }
  return [];
}
function normalizeConnectionRecord(raw) {
  const record3 = asRecord(raw);
  if (!record3) return null;
  const id = optionalString(record3.id);
  const name = optionalString(record3.name);
  if (!id || !name) return null;
  const dbType = optionalString(record3.db_type) ?? optionalString(record3.dbType) ?? "";
  return {
    id,
    name,
    dbType,
    host: optionalString(record3.host),
    port: optionalNumber(record3.port),
    database: optionalString(record3.database),
    groupPath: normalizeGroupPath(record3.group_path ?? record3.groupPath)
  };
}
var DbxMcpClient = class {
  options;
  initializeTimeoutMs;
  requestTimeoutMs;
  closeGraceMs;
  restartBackoffBaseMs;
  restartBackoffMaxMs;
  clientInfo;
  child = null;
  located = null;
  state = "not_started";
  lastError = null;
  closed = false;
  startPromise = null;
  nextRestartAt = 0;
  restartAttempt = 0;
  nextId = 1;
  stdoutBuffer = "";
  lastStderr = "";
  pending = /* @__PURE__ */ new Map();
  constructor(options = {}) {
    this.options = options;
    this.initializeTimeoutMs = options.initializeTimeoutMs ?? DEFAULT_INITIALIZE_TIMEOUT_MS;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.closeGraceMs = options.closeGraceMs ?? DEFAULT_CLOSE_GRACE_MS;
    this.restartBackoffBaseMs = options.restartBackoffBaseMs ?? DEFAULT_RESTART_BACKOFF_BASE_MS;
    this.restartBackoffMaxMs = options.restartBackoffMaxMs ?? DEFAULT_RESTART_BACKOFF_MAX_MS;
    this.clientInfo = options.clientInfo ?? { name: "vetta-dbx", version: SERVICE_VERSION };
    if (options.binary) this.located = options.binary;
  }
  getStatus() {
    return {
      state: this.state,
      path: this.located?.path ?? null,
      version: this.located?.version ?? null,
      lastError: this.lastError
    };
  }
  /** Checks that dbx-mcp can be found without spawning the long-lived process. */
  async probe() {
    if (this.closed) return this.getStatus();
    if (!this.located) {
      try {
        this.located = this.locate();
        if (this.state === "missing") this.state = "not_started";
        this.lastError = null;
      } catch (error) {
        const failure2 = error instanceof DbxError ? error : new DbxError("dbx_mcp_missing", sanitizeErrorMessage(messageOf(error)));
        this.state = "missing";
        this.lastError = failure2.toFailure();
      }
    }
    return this.getStatus();
  }
  async listConnections() {
    await this.ensureReady();
    const result = await this.callTool("dbx_list_connections", {}, this.requestTimeoutMs, "dbx_mcp_failed");
    const structured = result.structuredContent;
    let raw = parseConnectionsPayload(structured);
    if (raw.length === 0) {
      const text3 = contentText(result);
      if (text3) {
        try {
          raw = parseConnectionsPayload(JSON.parse(text3));
        } catch {
        }
      }
    }
    return raw.map((entry) => normalizeConnectionRecord(entry)).filter((entry) => entry !== null);
  }
  /** Runs one read-only statement. dbx-mcp itself rejects anything that could write. */
  async query(request) {
    const result = await this.runSql("dbx_query", request, {
      max_rows: Math.min(MAX_ROWS, Math.max(1, Math.trunc(request.maxRows ?? MAX_ROWS)))
    });
    const structured = asRecord(result.structuredContent);
    const statement = toStatement(structured?.result ?? structured);
    if (!statement) throw new DbxError("query_failed", "dbx-mcp returned an invalid query result.");
    return statement;
  }
  /**
   * Runs a statement or script that may write. Never retried: once the request has been sent,
   * a missing answer is reported as an unknown outcome instead of a failure.
   */
  async execute(request) {
    const result = await this.runSql("dbx_execute_query", request, { max_rows: MAX_ROWS }, "write_outcome_unknown");
    const statements = toStatements(result.structuredContent);
    if (statements.length === 0) {
      throw new DbxError("write_outcome_unknown", "dbx-mcp answered without a readable result.");
    }
    return statements;
  }
  async explain(request) {
    return toPlan((await this.runSql("dbx_explain_query", request)).structuredContent);
  }
  async listDatabases(connectionId) {
    const result = await this.readTool("dbx_list_databases", { connection_id: connectionId });
    const databases = asRecord(result.structuredContent)?.databases;
    return Array.isArray(databases) ? databases.filter((name) => typeof name === "string") : [];
  }
  async listTables(connectionId, scope) {
    const result = await this.readTool("dbx_list_tables", { connection_id: connectionId, ...scope });
    return toTables(result.structuredContent);
  }
  async describeTables(connectionId, scope, tables) {
    const result = await this.readTool("dbx_get_schema_context", {
      connection_id: connectionId,
      ...scope,
      tables,
      max_tables: tables.length
    });
    return toTableDetails(result.structuredContent);
  }
  async searchSchema(connectionId, scope, keyword) {
    const result = await this.readTool("dbx_search_schema", { connection_id: connectionId, ...scope, keyword, limit: 100 });
    return toMatches(result.structuredContent);
  }
  /** Ends the child process and rejects in-flight requests. The client cannot be reused afterwards. */
  async close() {
    if (this.closed) return;
    this.closed = true;
    this.state = "closed";
    this.nextRestartAt = 0;
    this.rejectAllPending(new DbxError("dbx_mcp_failed", "The dbx-mcp client was closed."));
    const child = this.child;
    this.child = null;
    if (!child) return;
    try {
      child.stdin.end();
    } catch {
    }
    await new Promise((resolve) => {
      let done = false;
      let forceTimer;
      let giveUpTimer;
      const finish = () => {
        if (done) return;
        done = true;
        if (forceTimer) clearTimeout(forceTimer);
        if (giveUpTimer) clearTimeout(giveUpTimer);
        resolve();
      };
      if (child.exitCode !== null || child.signalCode !== null) {
        finish();
        return;
      }
      child.once("exit", finish);
      try {
        child.kill("SIGTERM");
      } catch {
        finish();
        return;
      }
      forceTimer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
        }
      }, this.closeGraceMs);
      giveUpTimer = setTimeout(finish, this.closeGraceMs + 500);
    });
  }
  async readTool(name, args) {
    await this.ensureReady();
    return this.callTool(name, args, this.requestTimeoutMs, "query_failed");
  }
  async runSql(tool, request, extra = {}, transportFailure = "query_failed") {
    const args = { connection_id: request.connectionId, sql: request.sql, ...extra };
    if (request.database !== void 0) args.database = request.database;
    if (request.timeoutSec !== void 0) args.timeout_secs = request.timeoutSec;
    await this.ensureReady();
    const timeoutMs = Math.max(this.requestTimeoutMs, request.timeoutSec === void 0 ? 0 : request.timeoutSec * 1e3 + 1e4);
    return this.callTool(tool, args, timeoutMs, "query_failed", transportFailure);
  }
  locate() {
    if (this.options.locate) return this.options.locate(this.options.customPath ?? null);
    return locateDbxMcp({
      customPath: this.options.customPath ?? null,
      env: this.options.env ? { ...process.env, ...this.options.env } : process.env
    });
  }
  /** Drops a cached binary so the next start searches again after a move, upgrade or failed launch. */
  forgetLocated() {
    if (!this.options.binary) this.located = null;
  }
  scheduleBackoff() {
    const now = Date.now();
    if (this.nextRestartAt > now) return;
    const delay = Math.min(this.restartBackoffMaxMs, this.restartBackoffBaseMs * 2 ** this.restartAttempt);
    this.restartAttempt += 1;
    this.nextRestartAt = now + delay;
  }
  async ensureReady() {
    if (this.closed) throw new DbxError("dbx_mcp_failed", "The dbx-mcp client is closed.");
    if (this.child && this.state === "ready") return;
    if (this.startPromise) return this.startPromise;
    this.startPromise = this.startProcess().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }
  async startProcess() {
    if (this.closed) throw new DbxError("dbx_mcp_failed", "The dbx-mcp client is closed.");
    const waitMs = this.nextRestartAt - Date.now();
    if (waitMs > 0) await sleep(waitMs);
    if (this.closed) throw new DbxError("dbx_mcp_failed", "The dbx-mcp client is closed.");
    let located = this.located;
    if (!located) {
      try {
        located = this.locate();
      } catch (error) {
        const failure2 = error instanceof DbxError ? error : new DbxError("dbx_mcp_missing", sanitizeErrorMessage(messageOf(error)));
        this.state = "missing";
        this.lastError = failure2.toFailure();
        throw failure2;
      }
      this.located = located;
    }
    const args = this.options.args ?? ["--stdio"];
    const env = { ...process.env, ...this.options.env };
    for (const [key2, value] of Object.entries(env)) if (value === void 0) delete env[key2];
    let child;
    try {
      child = (0, import_node_child_process.spawn)(located.path, args, {
        stdio: ["pipe", "pipe", "pipe"],
        env,
        detached: false,
        windowsHide: true
      });
    } catch (error) {
      const failure2 = new DbxError(
        "dbx_mcp_failed",
        `Could not start dbx-mcp: ${sanitizeErrorMessage(messageOf(error))}`,
        { cause: error }
      );
      this.state = "error";
      this.lastError = failure2.toFailure();
      this.forgetLocated();
      this.scheduleBackoff();
      throw failure2;
    }
    if (this.closed) {
      try {
        child.kill("SIGKILL");
      } catch {
      }
      throw new DbxError("dbx_mcp_failed", "The dbx-mcp client is closed.");
    }
    this.child = child;
    this.state = "starting";
    this.lastError = null;
    this.lastStderr = "";
    this.stdoutBuffer = "";
    this.attachChild(child);
    try {
      const initialized = await this.sendRequestRaw(
        "initialize",
        {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: this.clientInfo
        },
        this.initializeTimeoutMs,
        "dbx_mcp_failed"
      );
      if (!asRecord(initialized)) {
        throw new DbxError("dbx_mcp_failed", "dbx-mcp returned an invalid initialize response.");
      }
      this.sendNotification("notifications/initialized");
      this.state = "ready";
      this.lastError = null;
      this.restartAttempt = 0;
      this.nextRestartAt = 0;
    } catch (error) {
      const failure2 = error instanceof DbxError ? error : new DbxError(
        "dbx_mcp_failed",
        `Could not initialize dbx-mcp: ${sanitizeErrorMessage(messageOf(error))}`,
        { cause: error }
      );
      if (this.child === child) {
        this.child = null;
        try {
          child.kill("SIGTERM");
        } catch {
        }
      }
      this.rejectAllPending(failure2);
      if (this.closed) {
        this.state = "closed";
        throw failure2;
      }
      this.state = "error";
      this.lastError = failure2.toFailure();
      this.forgetLocated();
      this.scheduleBackoff();
      throw failure2;
    }
  }
  attachChild(child) {
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdin.on("error", () => {
    });
    child.stdout.on("data", (chunk) => {
      if (this.child !== child) return;
      this.stdoutBuffer += chunk;
      let newline = this.stdoutBuffer.indexOf("\n");
      while (newline >= 0) {
        const line = this.stdoutBuffer.slice(0, newline);
        this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
        this.handleStdoutLine(line);
        newline = this.stdoutBuffer.indexOf("\n");
      }
    });
    child.stderr.on("data", (chunk) => {
      if (this.child !== child) return;
      this.lastStderr = `${this.lastStderr}${chunk}`.slice(-2e3);
    });
    child.on("error", (error) => {
      if (this.child !== child) return;
      this.child = null;
      this.state = "error";
      const failure2 = new DbxError(
        "dbx_mcp_failed",
        `dbx-mcp could not run: ${sanitizeErrorMessage(messageOf(error))}`,
        { cause: error }
      );
      this.lastError = failure2.toFailure();
      this.rejectAllPending(failure2);
      this.forgetLocated();
      if (!this.closed) this.scheduleBackoff();
    });
    child.on("exit", (code, signal) => {
      if (this.child !== child) return;
      this.child = null;
      this.stdoutBuffer = "";
      this.state = "error";
      const detail = this.lastStderr.trim();
      const status = code !== null ? `code ${code}` : signal ?? "unknown signal";
      const failure2 = new DbxError(
        "dbx_mcp_failed",
        `dbx-mcp exited unexpectedly (${status}).${detail ? ` ${sanitizeErrorMessage(detail)}` : ""}`
      );
      this.lastError = failure2.toFailure();
      this.rejectAllPending(failure2);
      this.forgetLocated();
      if (!this.closed) this.scheduleBackoff();
    });
  }
  handleStdoutLine(line) {
    const trimmed = line.trim();
    if (!trimmed) return;
    let message;
    try {
      message = JSON.parse(trimmed);
    } catch {
      return;
    }
    const record3 = asRecord(message);
    if (!record3) return;
    const rawId = record3.id;
    const method = optionalString(record3.method);
    if (rawId !== void 0 && rawId !== null && method) {
      this.writeRaw({ jsonrpc: "2.0", id: rawId, error: { code: -32601, message: "Method not implemented" } });
      return;
    }
    if (rawId === void 0 || rawId === null) return;
    const id = Number(rawId);
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    clearTimeout(pending.timer);
    const errorRecord = asRecord(record3.error);
    if (errorRecord) {
      const reason = optionalString(errorRecord.message) ?? "dbx-mcp reported an error";
      pending.reject(new DbxError(pending.failureCode, sanitizeErrorMessage(reason)));
      return;
    }
    pending.resolve(record3.result);
  }
  sendRequestRaw(method, params, timeoutMs, failureCode) {
    const child = this.child;
    if (!child) return Promise.reject(new DbxError(failureCode, "dbx-mcp is not running."));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        reject(new DbxError(failureCode, `dbx-mcp did not answer ${method} in time.`));
      }, timeoutMs);
      this.pending.set(id, { method, failureCode, resolve, reject, timer });
      const line = `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}
`;
      child.stdin.write(line, (error) => {
        if (!error) return;
        const pending = this.pending.get(id);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.pending.delete(id);
        reject(new DbxError(failureCode, `Could not write to dbx-mcp: ${sanitizeErrorMessage(error.message)}`));
      });
    });
  }
  sendNotification(method, params) {
    this.writeRaw({ jsonrpc: "2.0", method, ...params === void 0 ? {} : { params } });
  }
  writeRaw(message) {
    const child = this.child;
    if (!child) return;
    try {
      child.stdin.write(`${JSON.stringify(message)}
`);
    } catch {
    }
  }
  async callTool(name, args, timeoutMs, failureCode, transportFailure = failureCode) {
    let raw;
    try {
      raw = await this.sendRequestRaw("tools/call", { name, arguments: args }, timeoutMs, failureCode);
    } catch (error) {
      if (transportFailure === failureCode) throw error;
      throw new DbxError(transportFailure, sanitizeErrorMessage(messageOf(error)), { cause: error });
    }
    const result = asRecord(raw);
    if (!result) throw new DbxError(transportFailure, `dbx-mcp returned an invalid response for ${name}.`);
    const isError = result.isError === true || result.is_error === true;
    if (isError) throw mapDbxToolError(contentText(result), failureCode, name);
    return result;
  }
  rejectAllPending(error) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
};

// src/dbx-service.ts
var import_node_fs3 = require("node:fs");
var import_node_path3 = require("node:path");

// src/settings-store.ts
var import_node_fs2 = require("node:fs");
var import_node_path2 = require("node:path");
var MAX_PATH_CHARS = 4096;
function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function readPath(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
function readIds(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id) => typeof id === "string" && id.trim() !== ""))];
}
function validateSettingsUpdate(raw) {
  if (!isRecord(raw)) throw new DbxError("invalid_request", "Settings must be an object.");
  const update = {};
  for (const [key2, value] of Object.entries(raw)) {
    if (key2 === "dbxMcpPath") {
      if (value !== null && (typeof value !== "string" || value.length > MAX_PATH_CHARS)) {
        throw new DbxError("invalid_request", "dbxMcpPath must be a path or null.");
      }
      update.dbxMcpPath = readPath(value);
    } else if (key2 === "autoRunConnectionIds") {
      if (!Array.isArray(value) || value.some((id) => typeof id !== "string" || !id.trim())) {
        throw new DbxError("invalid_request", "autoRunConnectionIds must be a list of connection ids.");
      }
      update.autoRunConnectionIds = readIds(value);
    } else {
      throw new DbxError("invalid_request", `Unknown settings field: ${key2}`);
    }
  }
  return update;
}
var SettingsStore = class {
  constructor(dataDir2) {
    this.dataDir = dataDir2;
    this.path = (0, import_node_path2.join)(dataDir2, "settings.json");
    this.settings = this.load();
  }
  settings;
  path;
  get() {
    return structuredClone(this.settings);
  }
  update(update) {
    const next = { ...this.settings, ...update };
    (0, import_node_fs2.mkdirSync)(this.dataDir, { recursive: true });
    const temp = `${this.path}.${process.pid}.tmp`;
    try {
      (0, import_node_fs2.writeFileSync)(temp, `${JSON.stringify(next, null, 2)}
`, "utf8");
      (0, import_node_fs2.renameSync)(temp, this.path);
    } finally {
      (0, import_node_fs2.rmSync)(temp, { force: true });
    }
    this.settings = next;
    return this.get();
  }
  /** Version 0.1 files only contribute dbxMcpPath; a damaged file means every write asks first. */
  load() {
    try {
      const raw = JSON.parse((0, import_node_fs2.readFileSync)(this.path, "utf8"));
      if (!isRecord(raw)) return structuredClone(DEFAULT_SETTINGS);
      return { dbxMcpPath: readPath(raw.dbxMcpPath), autoRunConnectionIds: readIds(raw.autoRunConnectionIds) };
    } catch {
      return structuredClone(DEFAULT_SETTINGS);
    }
  }
};

// src/dbx-service.ts
var RETIRED_FILES = ["history", "latest", "connections.json"];
var DbxService = class {
  settingsStore;
  createClient;
  client;
  connectionCache = null;
  constructor({ dataDir: dataDir2, createClient }) {
    for (const name of RETIRED_FILES) {
      try {
        (0, import_node_fs3.rmSync)((0, import_node_path3.join)(dataDir2, name), { recursive: true, force: true });
      } catch {
      }
    }
    this.settingsStore = new SettingsStore(dataDir2);
    this.createClient = createClient;
    this.client = createClient(this.settingsStore.get().dbxMcpPath);
  }
  health() {
    return { ok: true, service: PLUGIN_ID, version: SERVICE_VERSION };
  }
  /** Cached in memory so resolving a name does not add a DBX call to every query. */
  async connections(refresh) {
    if (refresh || !this.connectionCache) this.connectionCache = await this.client.listConnections();
    return { connections: this.connectionCache, dbxMcp: this.client.getStatus() };
  }
  query(request) {
    return this.client.query(request);
  }
  async execute(request) {
    return { statements: await this.client.execute(request) };
  }
  explain(request) {
    return this.client.explain(request);
  }
  async schema(request) {
    const { connectionId, tables, keyword } = request;
    const scope = {
      ...request.database === void 0 ? {} : { database: request.database },
      ...request.schema === void 0 ? {} : { schema: request.schema }
    };
    if (tables?.length) {
      return { kind: "details", tables: await this.client.describeTables(connectionId, scope, tables) };
    }
    if (keyword) return { kind: "matches", matches: await this.client.searchSchema(connectionId, scope, keyword) };
    if (request.database === void 0) {
      const { connections } = await this.connections(false);
      const connection = connections.find((item) => item.id === connectionId);
      if (!connection) throw new DbxError("not_found", "Unknown connection.");
      if (!connection.database) {
        const databases = await this.client.listDatabases(connectionId);
        if (databases.length > 1) return { kind: "databases", databases };
      }
    }
    return { kind: "tables", tables: await this.client.listTables(connectionId, scope) };
  }
  settings() {
    return this.settingsStore.get();
  }
  async updateSettings(raw) {
    const before = this.settingsStore.get();
    const next = this.settingsStore.update(validateSettingsUpdate(raw));
    if (before.dbxMcpPath !== next.dbxMcpPath) {
      const previous = this.client;
      this.client = this.createClient(next.dbxMcpPath);
      this.connectionCache = null;
      await previous.close();
    }
    return next;
  }
  close() {
    return this.client.close();
  }
};

// src/http-router.ts
var import_node_crypto = require("node:crypto");
var import_node_http = require("node:http");
var MAX_BODY_BYTES = MAX_SQL_CHARS * 4 + 16 * 1024;
var HTTP_STATUS = {
  dbx_mcp_missing: 503,
  dbx_mcp_failed: 502,
  read_only: 403,
  high_risk_blocked: 403,
  connection_denied: 403,
  connection_failed: 502,
  query_failed: 422,
  not_read_only: 422,
  write_outcome_unknown: 504,
  invalid_request: 400,
  unauthorized: 401,
  not_found: 404,
  unknown: 500
};
var BodyTooLargeError = class extends Error {
  constructor() {
    super("Request body is too large.");
    this.name = "BodyTooLargeError";
  }
};
function failure(code, message) {
  return { code, message };
}
function toFailure(error) {
  if (error instanceof DbxError) return error.toFailure();
  return {
    code: "unknown",
    message: sanitizeErrorMessage(error instanceof Error ? error.message : String(error))
  };
}
function isAuthorized(request, token2) {
  const given = Buffer.from(request.headers.authorization ?? "");
  const expected = Buffer.from(`Bearer ${token2}`);
  return given.length === expected.length && (0, import_node_crypto.timingSafeEqual)(given, expected);
}
function isLocalHost(hostHeader) {
  if (!hostHeader) return false;
  const trimmed = hostHeader.trim().toLowerCase();
  let hostname;
  if (trimmed.startsWith("[")) {
    const end = trimmed.indexOf("]");
    if (end < 0) return false;
    hostname = trimmed.slice(1, end);
  } else {
    hostname = trimmed.split(":")[0] ?? "";
  }
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
}
function reply(response, status, body) {
  if (response.destroyed) return;
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(body));
}
function replyFailure(response, value, statusOverride) {
  const body = { error: value };
  reply(response, statusOverride ?? HTTP_STATUS[value.code] ?? 500, body);
}
async function readBodyText(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new BodyTooLargeError();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
async function readJsonObject(request) {
  let parsed;
  try {
    parsed = JSON.parse(await readBodyText(request));
  } catch (error) {
    if (error instanceof BodyTooLargeError) throw error;
    throw new DbxError("invalid_request", "The request body is not valid JSON.");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new DbxError("invalid_request", "The request body must be a JSON object.");
  }
  return parsed;
}
function optionalText(body, name, maxChars = 500) {
  const value = body[name];
  if (value === void 0) return void 0;
  if (typeof value !== "string" || !value.trim() || value.length > maxChars) {
    throw new DbxError("invalid_request", `${name} must be a non-empty string of at most ${maxChars} characters.`);
  }
  return value;
}
function requiredText(body, name, maxChars) {
  const value = optionalText(body, name, maxChars);
  if (value === void 0) throw new DbxError("invalid_request", `${name} is required.`);
  return value;
}
function integer(body, name, max, fallback) {
  const value = body[name];
  if (value === void 0) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max) {
    throw new DbxError("invalid_request", `${name} must be an integer between 1 and ${max}.`);
  }
  return value;
}
function optional(key2, value) {
  return value === void 0 ? {} : { [key2]: value };
}
function sqlRequest(body) {
  return {
    connectionId: requiredText(body, "connectionId"),
    sql: requiredText(body, "sql", MAX_SQL_CHARS),
    ...optional("database", optionalText(body, "database"))
  };
}
function tableNames(body) {
  const value = body.tables;
  if (value === void 0) return void 0;
  if (!Array.isArray(value) || value.length > MAX_DESCRIBE_TABLES || value.some((name) => typeof name !== "string" || !name)) {
    throw new DbxError("invalid_request", `tables must list at most ${MAX_DESCRIBE_TABLES} table names.`);
  }
  return value;
}
var timeoutSec = (body) => integer(body, "timeoutSec", MAX_QUERY_TIMEOUT_SEC, DEFAULT_QUERY_TIMEOUT_SEC);
var key = (route2) => `${route2.method} ${route2.path}`;
var HANDLERS = /* @__PURE__ */ new Map([
  [key(ROUTES.health), async (service2) => service2.health()],
  [key(ROUTES.connections), async (service2, request) => service2.connections((await readJsonObject(request)).refresh === true)],
  [
    key(ROUTES.query),
    async (service2, request) => {
      const body = await readJsonObject(request);
      return service2.query({
        ...sqlRequest(body),
        maxRows: integer(body, "maxRows", MAX_ROWS, MAX_ROWS),
        timeoutSec: timeoutSec(body)
      });
    }
  ],
  [
    key(ROUTES.execute),
    async (service2, request) => {
      const body = await readJsonObject(request);
      return service2.execute({ ...sqlRequest(body), timeoutSec: timeoutSec(body) });
    }
  ],
  [key(ROUTES.explain), async (service2, request) => service2.explain(sqlRequest(await readJsonObject(request)))],
  [
    key(ROUTES.schema),
    async (service2, request) => {
      const body = await readJsonObject(request);
      return service2.schema({
        connectionId: requiredText(body, "connectionId"),
        ...optional("database", optionalText(body, "database")),
        ...optional("schema", optionalText(body, "schema")),
        ...optional("keyword", optionalText(body, "keyword")),
        ...optional("tables", tableNames(body))
      });
    }
  ],
  [key(ROUTES.settingsGet), async (service2) => service2.settings()],
  [key(ROUTES.settingsPut), async (service2, request) => service2.updateSettings(await readJsonObject(request))]
]);
async function route(service2, token2, request, response) {
  if (!isLocalHost(request.headers.host)) {
    replyFailure(response, failure("invalid_request", "Host is not allowed."), 403);
    return;
  }
  if (!isAuthorized(request, token2)) {
    replyFailure(response, failure("unauthorized", "Unauthorized."));
    return;
  }
  const { pathname } = new URL(request.url ?? "/", "http://127.0.0.1");
  const handler = HANDLERS.get(`${request.method ?? "GET"} ${pathname}`);
  if (!handler) {
    replyFailure(response, failure("not_found", "No such endpoint."));
    return;
  }
  reply(response, 200, await handler(service2, request));
}
function createDbxHttpServer(service2, token2) {
  return (0, import_node_http.createServer)((request, response) => {
    void route(service2, token2, request, response).catch((error) => {
      if (error instanceof BodyTooLargeError) replyFailure(response, failure("invalid_request", error.message), 413);
      else replyFailure(response, toFailure(error));
    });
  });
}

// src/main.ts
var port = Number(process.env.VETTA_SERVICE_PORT);
var token = process.env.VETTA_DBX_TOKEN;
if (!Number.isInteger(port) || port <= 0 || !token) {
  console.error("VETTA_SERVICE_PORT and VETTA_DBX_TOKEN are required");
  process.exit(1);
}
delete process.env.VETTA_DBX_TOKEN;
var dataDir = process.env.VETTA_SERVICE_DATA_DIR ?? (0, import_node_path4.join)(process.cwd(), "service-data");
var service = new DbxService({ dataDir, createClient: (customPath) => new DbxMcpClient({ customPath }) });
var server = createDbxHttpServer(service, token);
server.listen(port, "127.0.0.1");
var stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  server.close();
  server.closeAllConnections();
  void service.close().finally(() => process.exit(0));
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
var parent = process.ppid;
setInterval(() => {
  try {
    process.kill(parent, 0);
  } catch {
    stop();
  }
}, 5e3).unref();
