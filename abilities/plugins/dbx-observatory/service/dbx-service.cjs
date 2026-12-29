"use strict";

// src/main.ts
var import_node_path5 = require("node:path");

// src/dbx-mcp-client.ts
var import_node_child_process = require("node:child_process");
var import_node_fs = require("node:fs");
var import_node_os = require("node:os");
var import_node_path = require("node:path");

// src/contract.ts
var PLUGIN_ID = "dbx-observatory";
function normalizeEngine(dbType) {
  const value = dbType.trim().toLowerCase();
  if (value === "postgres" || value === "postgresql" || value === "pg") return "postgres";
  if (value === "mysql") return "mysql";
  if (value === "mariadb") return "mariadb";
  return null;
}
var METRIC_KEYS = [
  "response_ms",
  "uptime_sec",
  "connections_used",
  "connections_max",
  "sessions_active",
  "sessions_idle",
  "sessions_idle_in_tx",
  "longest_tx_sec",
  "longest_query_sec",
  "lock_waiters",
  "tps",
  "qps",
  "rollback_ratio",
  "cache_hit_ratio",
  "deadlocks_delta",
  "temp_disk_ratio",
  "total_size_bytes",
  "replication_lag_sec"
];
function emptyMetricValues() {
  return Object.fromEntries(METRIC_KEYS.map((key) => [key, null]));
}
var MIN_SAMPLE_INTERVAL_SEC = 60;
var MAX_SAMPLE_INTERVAL_SEC = 3600;
var DEFAULT_SAMPLE_INTERVAL_SEC = 300;
var MIN_RETENTION_DAYS = 1;
var MAX_RETENTION_DAYS = 365;
var DEFAULT_RETENTION_DAYS = 7;
var DEFAULT_SETTINGS = {
  sampleIntervalSec: DEFAULT_SAMPLE_INTERVAL_SEC,
  retentionDays: DEFAULT_RETENTION_DAYS,
  connections: {},
  dbxMcpPath: null
};
function connectionSettings(settings, connectionId) {
  return settings.connections[connectionId] ?? { enabled: false, environment: "development" };
}
var ROUTES = {
  health: { method: "GET", path: "/health" },
  connections: { method: "GET", path: "/api/v1/connections" },
  overview: { method: "GET", path: "/api/v1/overview" },
  series: { method: "GET", path: "/api/v1/series" },
  slowQueries: { method: "GET", path: "/api/v1/slow-queries" },
  /**
   * GET /api/v1/capacity?connectionId=...[&database=...]
   * For PostgreSQL, `database` asks for that database's tables; the result is cached for 1 hour.
   * MySQL returns instance-wide tables with `tablesDatabase: null`.
   */
  capacity: { method: "GET", path: "/api/v1/capacity" },
  blocking: { method: "GET", path: "/api/v1/blocking" },
  alerts: { method: "GET", path: "/api/v1/alerts" },
  settingsGet: { method: "GET", path: "/api/v1/settings" },
  settingsPut: { method: "PUT", path: "/api/v1/settings" },
  sampleNow: { method: "POST", path: "/api/v1/sample" }
};
var ROUTE_LIST = [
  { name: "health", ...ROUTES.health, implemented: true },
  { name: "connections", ...ROUTES.connections, implemented: true },
  { name: "overview", ...ROUTES.overview, implemented: true },
  { name: "series", ...ROUTES.series, implemented: true },
  { name: "slowQueries", ...ROUTES.slowQueries, implemented: true },
  { name: "capacity", ...ROUTES.capacity, implemented: true },
  { name: "blocking", ...ROUTES.blocking, implemented: true },
  { name: "alerts", ...ROUTES.alerts, implemented: true },
  { name: "settingsGet", ...ROUTES.settingsGet, implemented: true },
  { name: "settingsPut", ...ROUTES.settingsPut, implemented: true },
  { name: "sampleNow", ...ROUTES.sampleNow, implemented: true }
];

// src/dbx-mcp-client.ts
var IS_WINDOWS = process.platform === "win32";
var DEFAULT_INITIALIZE_TIMEOUT_MS = 1e4;
var DEFAULT_REQUEST_TIMEOUT_MS = 3e4;
var DEFAULT_CLOSE_GRACE_MS = 2e3;
var DEFAULT_RESTART_BACKOFF_BASE_MS = 500;
var DEFAULT_RESTART_BACKOFF_MAX_MS = 3e4;
var MAX_ERROR_MESSAGE_CHARS = 500;
var DbxMcpError = class extends Error {
  code;
  upstreamCode;
  constructor(code, message, options = {}) {
    super(message, options.cause === void 0 ? void 0 : { cause: options.cause });
    this.name = "DbxMcpError";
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
  let text = raw.replace(/[\u0000-\u001f\u007f]+/gu, " ").replace(/\s+/gu, " ").trim();
  text = text.replace(/\b([a-z][a-z0-9+.-]*:\/\/)([^/\s@]+)@/giu, "$1***@");
  text = text.replace(/(^|\s)([A-Za-z0-9._-]+):([^\s@:/]{1,})@([A-Za-z0-9.-]+)/gu, "$1$2:***@$4");
  text = text.replace(
    /\b(password|passwd|pwd|secret|token|api[_-]?key)\s*([:=])\s*("[^"]*"|'[^']*'|\S+)/giu,
    "$1$2***"
  );
  text = text.replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/giu, "Bearer ***");
  if (text.length > MAX_ERROR_MESSAGE_CHARS) text = `${text.slice(0, MAX_ERROR_MESSAGE_CHARS - 1)}…`;
  return text;
}
var DENIED_CODES = /* @__PURE__ */ new Set([
  "MCP_READ_ONLY",
  "READ_ONLY_QUERY_REJECTED",
  "CONNECTION_OUT_OF_SCOPE",
  "DATABASE_OUT_OF_SCOPE",
  "TOOL_OUT_OF_SCOPE",
  "SQL_BLOCKED",
  "TOOL_BLOCKED",
  "CONNECTION_READ_ONLY",
  "PERMISSION_DENIED"
]);
var MCP_FAILED_CODES = /* @__PURE__ */ new Set([
  "DBX_NOT_RUNNING",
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
function extractDbxErrorCode(text) {
  const explicit = /\bError\s*\[([A-Z][A-Z0-9_]+)\]/u.exec(text);
  if (explicit?.[1]) return explicit[1];
  const known = /\b([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\b/gu;
  let match;
  while ((match = known.exec(text)) !== null) {
    const candidate = match[1];
    if (candidate && (DENIED_CODES.has(candidate) || MCP_FAILED_CODES.has(candidate) || CONNECTION_FAILED_CODES.has(candidate) || QUERY_FAILED_CODES.has(candidate))) {
      return candidate;
    }
  }
  return null;
}
function mapDbxToolError(text, defaultCode, toolName) {
  const upstreamCode = extractDbxErrorCode(text);
  let code = defaultCode;
  if (upstreamCode) {
    if (DENIED_CODES.has(upstreamCode)) code = "connection_denied";
    else if (MCP_FAILED_CODES.has(upstreamCode)) code = "dbx_mcp_failed";
    else if (CONNECTION_FAILED_CODES.has(upstreamCode)) code = "connection_failed";
    else if (QUERY_FAILED_CODES.has(upstreamCode)) code = "query_failed";
  }
  if (!upstreamCode && /\b(connection refused|connection failed|could not connect|failed to connect|authentication failed|access denied for user|no route to host|unknown database)\b/iu.test(text)) {
    code = "connection_failed";
  }
  const reason = sanitizeErrorMessage(text) || `dbx-mcp rejected ${toolName}.`;
  return new DbxMcpError(code, reason, upstreamCode ? { upstreamCode } : {});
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
        throw new DbxMcpError("dbx_mcp_missing", "The configured dbx-mcp path is not an executable file.");
      }
      continue;
    }
    const version = readDbxMcpVersion(candidate.path);
    if (!version) {
      if (candidate.explicit) {
        throw new DbxMcpError("dbx_mcp_missing", "The configured dbx-mcp did not answer --version.");
      }
      continue;
    }
    return { path: candidate.path, version };
  }
  throw new DbxMcpError(
    "dbx_mcp_missing",
    "dbx-mcp was not found. Install DBX Desktop or set the dbx-mcp path in the plugin settings."
  );
}
function contentText(result) {
  const content = result.content;
  if (!Array.isArray(content)) return "";
  return content.map((item) => {
    const record = asRecord(item);
    return record && typeof record.text === "string" ? record.text : "";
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
  const record = asRecord(value);
  if (!record) return [];
  if (Array.isArray(record.connections)) return record.connections;
  const result = asRecord(record.result);
  if (result) {
    if (Array.isArray(result.connections)) return result.connections;
    if (Array.isArray(result)) return result;
  }
  return [];
}
function normalizeConnectionRecord(raw) {
  const record = asRecord(raw);
  if (!record) return null;
  const id = optionalString(record.id);
  const name = optionalString(record.name);
  if (!id || !name) return null;
  const dbType = optionalString(record.db_type) ?? optionalString(record.dbType) ?? "";
  return {
    id,
    name,
    dbType,
    host: optionalString(record.host),
    port: optionalNumber(record.port),
    database: optionalString(record.database),
    groupPath: normalizeGroupPath(record.group_path ?? record.groupPath),
    note: optionalString(record.note)
  };
}
function parseQueryPayload(value) {
  const record = asRecord(value);
  if (!record) throw new DbxMcpError("query_failed", "dbx-mcp returned an invalid query result.");
  const columns = Array.isArray(record.columns) ? record.columns.map((column) => typeof column === "string" ? column : String(column)) : [];
  const rawRows = Array.isArray(record.rows) ? record.rows : [];
  const rows = rawRows.map((row) => {
    if (Array.isArray(row)) return row;
    const rowRecord = asRecord(row);
    if (rowRecord) return columns.map((column) => rowRecord[column] ?? null);
    return [row];
  });
  const executionTime = optionalNumber(record.execution_time_ms);
  if (executionTime === null) throw new DbxMcpError("query_failed", "dbx-mcp returned a query result without execution_time_ms.");
  return {
    columns,
    rows,
    execution_time_ms: executionTime,
    truncated: record.truncated === true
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
    this.clientInfo = options.clientInfo ?? { name: "vetta-dbx-observatory", version: "0.1.0" };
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
        const failure2 = error instanceof DbxMcpError ? error : new DbxMcpError("dbx_mcp_missing", sanitizeErrorMessage(messageOf(error)));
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
      const text = contentText(result);
      if (text) {
        try {
          raw = parseConnectionsPayload(JSON.parse(text));
        } catch {
        }
      }
    }
    return raw.map((entry) => normalizeConnectionRecord(entry)).filter((entry) => entry !== null);
  }
  async query(connectionId, sql, options = {}) {
    if (!connectionId.trim()) throw new DbxMcpError("invalid_request", "A connection id is required.");
    if (!sql.trim()) throw new DbxMcpError("invalid_request", "A SQL statement is required.");
    const args = { connection_id: connectionId, sql };
    if (options.database !== void 0) args.database = options.database;
    if (options.maxRows !== void 0) {
      const maxRows = Math.min(1e3, Math.max(1, Math.trunc(options.maxRows)));
      args.max_rows = maxRows;
    }
    if (options.timeoutSecs !== void 0) {
      const timeoutSecs = Math.min(3600, Math.max(1, Math.trunc(options.timeoutSecs)));
      args.timeout_secs = timeoutSecs;
    }
    await this.ensureReady();
    const timeoutMs = Math.max(
      this.requestTimeoutMs,
      options.timeoutSecs !== void 0 ? options.timeoutSecs * 1e3 + 1e4 : 0
    );
    const result = await this.callTool("dbx_query", args, timeoutMs, "query_failed");
    const structured = asRecord(result.structuredContent);
    let payload = structured?.result ?? structured;
    if (!asRecord(payload) || !Array.isArray(asRecord(payload)?.columns)) {
      const text = contentText(result);
      if (text) {
        try {
          payload = JSON.parse(text);
        } catch {
        }
      }
    }
    return parseQueryPayload(payload);
  }
  /** Ends the child process and rejects in-flight requests. The client cannot be reused afterwards. */
  async close() {
    if (this.closed) return;
    this.closed = true;
    this.state = "closed";
    this.nextRestartAt = 0;
    this.rejectAllPending(new DbxMcpError("dbx_mcp_failed", "The dbx-mcp client was closed."));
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
    if (this.closed) throw new DbxMcpError("dbx_mcp_failed", "The dbx-mcp client is closed.");
    if (this.child && this.state === "ready") return;
    if (this.startPromise) return this.startPromise;
    this.startPromise = this.startProcess().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }
  async startProcess() {
    if (this.closed) throw new DbxMcpError("dbx_mcp_failed", "The dbx-mcp client is closed.");
    const waitMs = this.nextRestartAt - Date.now();
    if (waitMs > 0) await sleep(waitMs);
    if (this.closed) throw new DbxMcpError("dbx_mcp_failed", "The dbx-mcp client is closed.");
    let located = this.located;
    if (!located) {
      try {
        located = this.locate();
      } catch (error) {
        const failure2 = error instanceof DbxMcpError ? error : new DbxMcpError("dbx_mcp_missing", sanitizeErrorMessage(messageOf(error)));
        this.state = "missing";
        this.lastError = failure2.toFailure();
        throw failure2;
      }
      this.located = located;
    }
    const args = this.options.args ?? ["--stdio"];
    const env = { ...process.env, ...this.options.env, DBX_MCP_ALLOW_WRITES: "0" };
    for (const [key, value] of Object.entries(env)) if (value === void 0) delete env[key];
    let child;
    try {
      child = (0, import_node_child_process.spawn)(located.path, args, {
        stdio: ["pipe", "pipe", "pipe"],
        env,
        detached: false,
        windowsHide: true
      });
    } catch (error) {
      const failure2 = new DbxMcpError(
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
      throw new DbxMcpError("dbx_mcp_failed", "The dbx-mcp client is closed.");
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
        throw new DbxMcpError("dbx_mcp_failed", "dbx-mcp returned an invalid initialize response.");
      }
      this.sendNotification("notifications/initialized");
      this.state = "ready";
      this.lastError = null;
      this.restartAttempt = 0;
      this.nextRestartAt = 0;
    } catch (error) {
      const failure2 = error instanceof DbxMcpError ? error : new DbxMcpError(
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
      const failure2 = new DbxMcpError(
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
      const failure2 = new DbxMcpError(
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
    const record = asRecord(message);
    if (!record) return;
    const rawId = record.id;
    const method = optionalString(record.method);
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
    const errorRecord = asRecord(record.error);
    if (errorRecord) {
      const reason = optionalString(errorRecord.message) ?? "dbx-mcp reported an error";
      pending.reject(new DbxMcpError(pending.failureCode, sanitizeErrorMessage(reason)));
      return;
    }
    pending.resolve(record.result);
  }
  sendRequestRaw(method, params, timeoutMs, failureCode) {
    const child = this.child;
    if (!child) return Promise.reject(new DbxMcpError(failureCode, "dbx-mcp is not running."));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        reject(new DbxMcpError(failureCode, `dbx-mcp did not answer ${method} in time.`));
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
        reject(new DbxMcpError(failureCode, `Could not write to dbx-mcp: ${sanitizeErrorMessage(error.message)}`));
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
  async callTool(name, args, timeoutMs, failureCode) {
    const raw = await this.sendRequestRaw("tools/call", { name, arguments: args }, timeoutMs, failureCode);
    const result = asRecord(raw);
    if (!result) throw new DbxMcpError(failureCode, `dbx-mcp returned an invalid response for ${name}.`);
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

// src/http-router.ts
var import_node_crypto = require("node:crypto");
var import_node_http = require("node:http");

// src/service-error.ts
var ServiceFailureError = class extends Error {
  code;
  constructor(code, message) {
    super(message);
    this.name = "ServiceFailureError";
    this.code = code;
  }
  toFailure() {
    return { code: this.code, message: this.message };
  }
};

// src/http-router.ts
var MAX_BODY_BYTES = 64 * 1024;
var HTTP_STATUS = {
  dbx_mcp_missing: 503,
  dbx_mcp_failed: 502,
  connection_denied: 403,
  connection_failed: 502,
  query_failed: 422,
  unsupported_engine: 422,
  invalid_request: 400,
  unauthorized: 401,
  not_implemented: 501,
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
  if (error instanceof DbxMcpError) return error.toFailure();
  if (error instanceof ServiceFailureError) return error.toFailure();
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
async function readJsonObject(request, allowEmpty) {
  const text = await readBodyText(request);
  if (!text.trim()) {
    if (allowEmpty) return {};
    throw new ServiceFailureError("invalid_request", "A JSON body is required.");
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ServiceFailureError("invalid_request", "The request body is not valid JSON.");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ServiceFailureError("invalid_request", "The request body must be a JSON object.");
  }
  return parsed;
}
function allowedQuery(url, allowed) {
  const allowedSet = new Set(allowed);
  for (const key of url.searchParams.keys()) {
    if (!allowedSet.has(key)) {
      throw new ServiceFailureError("invalid_request", `Unknown query parameter: ${key}`);
    }
  }
}
function requiredString(url, name) {
  const value = url.searchParams.get(name);
  if (value === null || !value.trim()) {
    throw new ServiceFailureError("invalid_request", `${name} is required.`);
  }
  return value;
}
function optionalString2(url, name) {
  if (!url.searchParams.has(name)) return void 0;
  const value = url.searchParams.get(name);
  if (value === null || !value.trim()) {
    throw new ServiceFailureError("invalid_request", `${name} must not be empty.`);
  }
  return value;
}
function numberParam(url, name) {
  const raw = url.searchParams.get(name);
  if (raw === null || !raw.trim()) {
    throw new ServiceFailureError("invalid_request", `${name} is required.`);
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new ServiceFailureError("invalid_request", `${name} must be a number.`);
  }
  return value;
}
function optionalPositiveInteger(url, name) {
  if (!url.searchParams.has(name)) return void 0;
  const value = numberParam(url, name);
  if (!Number.isInteger(value) || value <= 0) {
    throw new ServiceFailureError("invalid_request", `${name} must be a positive integer.`);
  }
  return value;
}
async function route(backend, token2, request, response) {
  if (!isLocalHost(request.headers.host)) {
    replyFailure(response, failure("invalid_request", "Host is not allowed."), 403);
    return;
  }
  if (!isAuthorized(request, token2)) {
    replyFailure(response, failure("unauthorized", "Unauthorized."));
    return;
  }
  const method = request.method ?? "GET";
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (method === "GET" && url.pathname === ROUTES.health.path) {
    allowedQuery(url, []);
    reply(response, 200, backend.health());
    return;
  }
  if (method === "GET" && url.pathname === ROUTES.connections.path) {
    allowedQuery(url, ["refresh"]);
    const refreshRaw = url.searchParams.get("refresh");
    if (refreshRaw !== null && !["1", "true", "0", "false"].includes(refreshRaw)) {
      throw new ServiceFailureError("invalid_request", "refresh must be 1, true, 0 or false.");
    }
    const refresh = refreshRaw === "1" || refreshRaw === "true";
    reply(response, 200, await backend.connections({ refresh }));
    return;
  }
  if (method === "GET" && url.pathname === ROUTES.overview.path) {
    allowedQuery(url, []);
    reply(response, 200, backend.overview());
    return;
  }
  if (method === "GET" && url.pathname === ROUTES.series.path) {
    allowedQuery(url, ["connectionId", "metric", "from", "to", "stepSec"]);
    const connectionId = requiredString(url, "connectionId");
    const metric = requiredString(url, "metric");
    if (!METRIC_KEYS.includes(metric)) {
      throw new ServiceFailureError("invalid_request", "Unknown metric.");
    }
    const from = numberParam(url, "from");
    const to = numberParam(url, "to");
    if (from >= to) throw new ServiceFailureError("invalid_request", "from must be earlier than to.");
    const stepSec = optionalPositiveInteger(url, "stepSec");
    reply(
      response,
      200,
      await backend.series({
        connectionId,
        metric,
        from,
        to,
        ...stepSec !== void 0 ? { stepSec } : {}
      })
    );
    return;
  }
  if (method === "GET" && url.pathname === ROUTES.slowQueries.path) {
    allowedQuery(url, ["connectionId"]);
    reply(response, 200, await backend.slowQueries(requiredString(url, "connectionId")));
    return;
  }
  if (method === "GET" && url.pathname === ROUTES.capacity.path) {
    allowedQuery(url, ["connectionId", "database"]);
    const connectionId = requiredString(url, "connectionId");
    const database = optionalString2(url, "database");
    reply(response, 200, await backend.capacity({ connectionId, ...database !== void 0 ? { database } : {} }));
    return;
  }
  if (method === "GET" && url.pathname === ROUTES.blocking.path) {
    allowedQuery(url, ["connectionId"]);
    reply(response, 200, await backend.blocking(requiredString(url, "connectionId")));
    return;
  }
  if (method === "GET" && url.pathname === ROUTES.alerts.path) {
    allowedQuery(url, []);
    reply(response, 200, backend.alerts());
    return;
  }
  if (method === "GET" && url.pathname === ROUTES.settingsGet.path) {
    allowedQuery(url, []);
    reply(response, 200, backend.settings());
    return;
  }
  if (method === "PUT" && url.pathname === ROUTES.settingsPut.path) {
    allowedQuery(url, []);
    const body = await readJsonObject(request, false);
    reply(response, 200, await backend.updateSettings(body));
    return;
  }
  if (method === "POST" && url.pathname === ROUTES.sampleNow.path) {
    allowedQuery(url, []);
    const body = await readJsonObject(request, true);
    for (const key of Object.keys(body)) {
      if (key !== "connectionId") {
        throw new ServiceFailureError("invalid_request", `Unknown field: ${key}`);
      }
    }
    let input = {};
    if ("connectionId" in body) {
      if (typeof body.connectionId !== "string" || !body.connectionId.trim()) {
        throw new ServiceFailureError("invalid_request", "connectionId must be a non-empty string.");
      }
      input = { connectionId: body.connectionId };
    }
    reply(response, 200, await backend.sampleNow(input));
    return;
  }
  replyFailure(response, failure("not_found", "No such endpoint."));
}
function createDbxHttpServer(backend, token2) {
  return (0, import_node_http.createServer)((request, response) => {
    void route(backend, token2, request, response).catch((error) => {
      if (error instanceof BodyTooLargeError) {
        replyFailure(response, failure("invalid_request", error.message), 413);
        return;
      }
      replyFailure(response, toFailure(error));
    });
  });
}

// src/metrics/metric-types.ts
var LIMITATION_CODES = {
  pgStatStatementsMissing: "pg_stat_statements_missing",
  pgStatStatementsNotPreloaded: "pg_stat_statements_not_preloaded",
  pgSessionDetailsRestricted: "pg_session_details_restricted",
  databaseSizeRestricted: "database_size_restricted",
  tpsExplicitTransactionsOnly: "tps_explicit_transactions_only",
  performanceSchemaDisabled: "performance_schema_disabled",
  performanceSchemaUnavailable: "performance_schema_unavailable",
  processPrivilegeMissing: "process_privilege_missing",
  deadlocksCounterUnavailable: "deadlocks_counter_unavailable",
  slowQueriesUnavailable: "slow_queries_unavailable",
  replicationStatusDenied: "replication_status_denied",
  sessionTxDetailsUnavailable: "session_tx_details_unavailable",
  resultTruncated: "query_result_truncated",
  unsupportedEngine: "unsupported_engine"
};
function emptyCounterSample() {
  return {
    uptimeSec: null,
    commits: null,
    rollbacks: null,
    queryCalls: null,
    cacheHits: null,
    cacheMisses: null,
    tmpTables: null,
    tmpDiskTables: null,
    tempFiles: null,
    tempBytes: null,
    deadlocks: null,
    statsReset: null
  };
}

// src/metrics/query-result.ts
function toRecords(result) {
  if (!result || !Array.isArray(result.columns) || !Array.isArray(result.rows)) {
    return [];
  }
  const columns = result.columns.map((column) => String(column).toLowerCase());
  const records = [];
  for (const row of result.rows) {
    if (!Array.isArray(row)) {
      continue;
    }
    const record = {};
    for (let index = 0; index < columns.length; index += 1) {
      record[columns[index]] = row[index];
    }
    records.push(record);
  }
  return records;
}
function firstRecord(result) {
  return toRecords(result)[0] ?? null;
}
function toNumber(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "bigint") {
    const converted = Number(value);
    return Number.isFinite(converted) ? converted : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") {
      return null;
    }
    const converted = Number(trimmed);
    return Number.isFinite(converted) ? converted : null;
  }
  return null;
}
function toStringValue(value) {
  if (value === null || value === void 0) {
    return null;
  }
  const text = typeof value === "string" ? value : String(value);
  return text === "" ? null : text;
}
function toBoolean(value) {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    if (value === 1) return true;
    if (value === 0) return false;
    return null;
  }
  if (typeof value === "bigint") {
    if (value === 1n) return true;
    if (value === 0n) return false;
    return null;
  }
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "t", "1", "yes", "y", "on"].includes(normalized)) {
      return true;
    }
    if (["false", "f", "0", "no", "n", "off"].includes(normalized)) {
      return false;
    }
  }
  return null;
}
function resultExecutionMs(result) {
  return toNumber(result?.execution_time_ms);
}
function resultTruncated(result) {
  return result?.truncated === true;
}

// src/metrics/version.ts
function parsePostgresVersionNum(versionNum) {
  if (versionNum === null || !Number.isFinite(versionNum) || versionNum <= 0) {
    return null;
  }
  const rounded = Math.trunc(versionNum);
  const major = Math.floor(rounded / 1e4);
  if (major >= 10) {
    const minor2 = rounded % 1e4;
    return { major, minor: minor2, patch: 0, raw: String(rounded) };
  }
  const minor = Math.floor(rounded / 100) % 100;
  const patch = rounded % 100;
  return { major, minor, patch, raw: String(rounded) };
}
function parseVersionText(text) {
  if (!text) {
    return null;
  }
  let candidate = text.trim();
  if (/mariadb/i.test(candidate) && candidate.startsWith("5.5.5-")) {
    candidate = candidate.slice("5.5.5-".length);
  }
  const match = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(candidate);
  if (!match) {
    return null;
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = match[3] === void 0 ? 0 : Number(match[3]);
  if (![major, minor, patch].every((part) => Number.isFinite(part))) {
    return null;
  }
  return { major, minor, patch, raw: text };
}
function detectMySqlEngine(versionText, fallback = "mysql") {
  if (versionText && /mariadb/i.test(versionText)) {
    return "mariadb";
  }
  return fallback === "mariadb" ? "mariadb" : "mysql";
}
function compareVersions(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}
function atLeast(version, major, minor = 0, patch = 0) {
  if (!version) {
    return false;
  }
  return compareVersions(version, { major, minor, patch, raw: "" }) >= 0;
}
function supportsPgLockWaitStart(version) {
  return version !== null && version.major >= 14;
}
function isPostgresSlowQueryExecTime(version) {
  return version === null ? true : version.major >= 13;
}
function isMysqlReplicaStatusSupported(engine, version) {
  if (engine === "mariadb") {
    return version === null ? true : atLeast(version, 10, 5, 1);
  }
  return version === null ? true : atLeast(version, 8, 0, 22);
}
function isMysqlDataLockWaitsSupported(engine, version) {
  if (engine !== "mysql") {
    return false;
  }
  return version === null ? true : atLeast(version, 8, 0, 1);
}
function isMysqlErrorSummarySupported(engine, version) {
  if (engine !== "mysql") {
    return false;
  }
  return version === null ? true : atLeast(version, 8, 0, 12);
}
function prefersPerformanceSchemaProcesslist(engine, version) {
  if (engine !== "mysql") {
    return false;
  }
  return version === null ? true : atLeast(version, 8, 0, 0);
}

// src/metrics/privacy.ts
var MAX_QUERY_TEMPLATE_LENGTH = 300;
var ALLOWED_STARTER = /^(select|insert|update|delete|merge|replace|with|values|table)(?=\s|\(|$)/i;
var INTERNAL_QUERY_PATTERNS = [
  /pg_stat_activity/i,
  /pg_stat_database/i,
  /pg_stat_statements/i,
  /pg_extension/i,
  /performance_schema\./i,
  /information_schema\.(?:processlist|innodb_trx)/i,
  /^select\s+@@/i
];
function stripSqlComments(sql, options = {}) {
  const hashComments = options.engine === "mysql" || options.engine === "mariadb";
  let output = "";
  let index = 0;
  let quote = null;
  while (index < sql.length) {
    const char = sql[index];
    if (quote !== null) {
      output += char;
      if (char === "\\" && quote !== "`" && index + 1 < sql.length) {
        output += sql[index + 1];
        index += 2;
        continue;
      }
      if (char === quote) {
        if (sql[index + 1] === quote) {
          output += sql[index + 1];
          index += 2;
          continue;
        }
        quote = null;
      }
      index += 1;
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      quote = char;
      output += char;
      index += 1;
      continue;
    }
    if (char === "-" && sql[index + 1] === "-") {
      while (index < sql.length && sql[index] !== "\n") {
        index += 1;
      }
      output += " ";
      continue;
    }
    if (char === "/" && sql[index + 1] === "*") {
      index += 2;
      while (index < sql.length && !(sql[index] === "*" && sql[index + 1] === "/")) {
        index += 1;
      }
      index += 2;
      output += " ";
      continue;
    }
    if (char === "#" && hashComments) {
      while (index < sql.length && sql[index] !== "\n") {
        index += 1;
      }
      output += " ";
      continue;
    }
    output += char;
    index += 1;
  }
  return output.replace(/\s+/g, " ").trim();
}
function sanitizeSlowQueryTemplate(raw, options = {}) {
  if (typeof raw !== "string") {
    return null;
  }
  const cleaned = stripSqlComments(raw, options);
  if (cleaned === "") {
    return null;
  }
  if (!ALLOWED_STARTER.test(cleaned)) {
    return null;
  }
  if (INTERNAL_QUERY_PATTERNS.some((pattern) => pattern.test(cleaned))) {
    return null;
  }
  const characters = Array.from(cleaned);
  if (characters.length <= MAX_QUERY_TEMPLATE_LENGTH) {
    return cleaned;
  }
  return characters.slice(0, MAX_QUERY_TEMPLATE_LENGTH).join("");
}

// src/metrics/postgres-metrics.ts
function quotePgIdent(identifier) {
  return `"${identifier.replace(/"/g, '""')}"`;
}
function buildPostgresCoreQuery(options = {}) {
  const statementCalls = options.pgStatStatementsSchema ? `,
  (SELECT COALESCE(SUM(calls), 0)
     FROM ${quotePgIdent(options.pgStatStatementsSchema)}.pg_stat_statements) AS statement_calls` : "";
  const lockWaiters = options.lockWaitStart === true;
  const waitersCte = lockWaiters ? `, waiters AS (
  SELECT MAX(EXTRACT(EPOCH FROM now() - l.waitstart))::bigint AS longest_lock_wait_sec
  FROM pg_locks l
  WHERE NOT l.granted
    AND l.pid <> pg_backend_pid()
)` : "";
  const lockWaitColumn = lockWaiters ? "waiters.longest_lock_wait_sec" : "NULL::bigint AS longest_lock_wait_sec";
  const waitersJoin = lockWaiters ? " CROSS JOIN waiters" : "";
  return `WITH act AS (
  SELECT
    count(*) FILTER (WHERE backend_type = 'client backend') AS client_backends,
    count(*) FILTER (WHERE query = '<insufficient privilege>') AS hidden_sessions,
    count(*) FILTER (WHERE backend_type = 'client backend' AND state = 'active' AND pid <> pg_backend_pid()) AS active,
    count(*) FILTER (WHERE backend_type = 'client backend' AND state = 'idle') AS idle,
    count(*) FILTER (WHERE backend_type = 'client backend' AND state IN ('idle in transaction', 'idle in transaction (aborted)')) AS idle_in_tx,
    count(*) FILTER (WHERE backend_type = 'client backend' AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()) AS lock_waiters,
    COALESCE(MAX(EXTRACT(EPOCH FROM now() - xact_start)) FILTER (WHERE backend_type = 'client backend' AND pid <> pg_backend_pid() AND xact_start IS NOT NULL), 0)::bigint AS longest_tx_sec,
    COALESCE(MAX(EXTRACT(EPOCH FROM now() - query_start)) FILTER (WHERE backend_type = 'client backend' AND state = 'active' AND pid <> pg_backend_pid()), 0)::bigint AS longest_query_sec,
    COALESCE(MAX(EXTRACT(EPOCH FROM now() - state_change)) FILTER (WHERE backend_type = 'client backend' AND state IN ('idle in transaction', 'idle in transaction (aborted)') AND pid <> pg_backend_pid()), 0)::bigint AS longest_idle_in_tx_sec
  FROM pg_stat_activity
), db AS (
  SELECT
    SUM(numbackends) AS numbackends,
    SUM(xact_commit) AS xact_commit,
    SUM(xact_rollback) AS xact_rollback,
    SUM(blks_read) AS blks_read,
    SUM(blks_hit) AS blks_hit,
    SUM(temp_files) AS temp_files,
    SUM(temp_bytes) AS temp_bytes,
    SUM(deadlocks) AS deadlocks,
    COALESCE(MAX(stats_reset)::text, '') || '|' || COALESCE(SUM(EXTRACT(EPOCH FROM stats_reset)), 0)::bigint::text AS stats_reset,
    COUNT(*) AS database_count
  FROM pg_stat_database
  WHERE datname IS NOT NULL
)${waitersCte}
SELECT
  current_setting('server_version_num')::int AS server_version_num,
  version() AS version_text,
  pg_is_in_recovery() AS is_standby,
  EXTRACT(EPOCH FROM now() - pg_postmaster_start_time())::bigint AS uptime_sec,
  current_setting('max_connections')::int AS max_connections,
  COALESCE(current_setting('shared_preload_libraries', true), '') AS preload_libraries,
  (SELECT n.nspname
     FROM pg_extension e
     JOIN pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname = 'pg_stat_statements') AS pg_stat_statements_schema,
  act.client_backends,
  act.hidden_sessions,
  act.active,
  act.idle,
  act.idle_in_tx,
  act.lock_waiters,
  act.longest_tx_sec,
  act.longest_query_sec,
  ${lockWaitColumn},
  act.longest_idle_in_tx_sec,
  db.numbackends,
  db.xact_commit,
  db.xact_rollback,
  db.blks_read,
  db.blks_hit,
  db.temp_files,
  db.temp_bytes,
  db.deadlocks,
  db.stats_reset,
  db.database_count${statementCalls}
FROM act CROSS JOIN db${waitersJoin}`;
}
function buildPostgresSlowQueriesQuery(options) {
  const timeColumns = isPostgresSlowQueryExecTime(options.version) ? "s.total_exec_time, s.mean_exec_time, s.max_exec_time" : "s.total_time AS total_exec_time, s.mean_time AS mean_exec_time, s.max_time AS max_exec_time";
  return `SELECT
  s.queryid,
  d.datname AS database_name,
  s.calls,
  ${timeColumns},
  s.rows,
  s.shared_blks_hit,
  s.shared_blks_read,
  s.temp_blks_written,
  left(s.query, 300) AS query_text
FROM ${quotePgIdent(options.schema)}.pg_stat_statements s
LEFT JOIN pg_database d ON d.oid = s.dbid
WHERE s.query NOT ILIKE '%pg_stat_%'
  AND s.query NOT ILIKE '%pg_extension%'
  AND s.query ~* '^[[:space:]]*(select|insert|update|delete|merge|with|values|table)[[:space:]]'
ORDER BY total_exec_time DESC
LIMIT 20`;
}
function buildPostgresDatabaseCapacityQuery() {
  return `WITH dbs AS (
  SELECT
    datname,
    oid,
    (has_database_privilege(oid, 'CONNECT') OR pg_has_role(current_user, 'pg_read_all_stats', 'USAGE')) AS accessible
  FROM pg_database
  WHERE datallowconn AND NOT datistemplate
), sized AS (
  SELECT
    datname,
    pg_database_size(datname) AS size_bytes,
    (datname = current_database()) AS is_current
  FROM dbs
  WHERE accessible
), summary AS (
  SELECT
    COALESCE(SUM(size_bytes), 0) AS total_bytes,
    (SELECT COUNT(*) FROM dbs WHERE NOT accessible) AS skipped_databases
  FROM sized
)
SELECT
  'database'::text AS kind,
  datname AS database_name,
  size_bytes,
  is_current,
  NULL::bigint AS skipped_databases
FROM sized
UNION ALL
SELECT
  'summary'::text AS kind,
  NULL::text AS database_name,
  total_bytes AS size_bytes,
  NULL::boolean AS is_current,
  skipped_databases
FROM summary
ORDER BY kind, size_bytes DESC`;
}
function buildPostgresTableCapacityQuery() {
  return `WITH top_size AS (
  SELECT
    current_database() AS database_name,
    schemaname AS schema_name,
    relname AS table_name,
    pg_total_relation_size(relid) AS total_bytes,
    pg_table_size(relid) AS table_bytes,
    pg_indexes_size(relid) AS index_bytes,
    n_live_tup AS est_rows,
    n_dead_tup AS dead_rows,
    CASE WHEN n_live_tup + n_dead_tup > 0
         THEN round(100.0 * n_dead_tup / (n_live_tup + n_dead_tup), 1)
         ELSE 0 END AS dead_pct,
    GREATEST(last_vacuum, last_autovacuum) AS last_vacuum,
    GREATEST(last_analyze, last_autoanalyze) AS last_analyze
  FROM pg_stat_user_tables
  ORDER BY pg_total_relation_size(relid) DESC
  LIMIT 30
),
top_dead AS (
  SELECT
    current_database() AS database_name,
    schemaname AS schema_name,
    relname AS table_name,
    pg_total_relation_size(relid) AS total_bytes,
    pg_table_size(relid) AS table_bytes,
    pg_indexes_size(relid) AS index_bytes,
    n_live_tup AS est_rows,
    n_dead_tup AS dead_rows,
    CASE WHEN n_live_tup + n_dead_tup > 0
         THEN round(100.0 * n_dead_tup / (n_live_tup + n_dead_tup), 1)
         ELSE 0 END AS dead_pct,
    GREATEST(last_vacuum, last_autovacuum) AS last_vacuum,
    GREATEST(last_analyze, last_autoanalyze) AS last_analyze
  FROM pg_stat_user_tables
  WHERE n_dead_tup > 0
  ORDER BY n_dead_tup DESC
  LIMIT 20
),
tabs AS (
  SELECT * FROM top_size
  UNION
  SELECT * FROM top_dead
)
SELECT
  'table'::text AS kind,
  database_name,
  schema_name,
  table_name,
  total_bytes,
  table_bytes,
  index_bytes,
  est_rows,
  dead_rows,
  dead_pct,
  last_vacuum,
  last_analyze
FROM tabs
ORDER BY total_bytes DESC`;
}
function choosePostgresTableDatabase(input) {
  const configured = input.configuredDatabase?.trim();
  if (configured) {
    return configured;
  }
  let best = null;
  for (const candidate of input.databases) {
    if (candidate.isTemplate === true) {
      continue;
    }
    if (best === null || candidate.sizeBytes > best.sizeBytes || candidate.sizeBytes === best.sizeBytes && candidate.name < best.name) {
      best = candidate;
    }
  }
  return best ? best.name : null;
}
function buildPostgresLockChainQuery(options = {}) {
  const waitSecColumn = options.lockWaitStart === true ? `(SELECT MAX(EXTRACT(EPOCH FROM now() - l.waitstart))::bigint
     FROM pg_locks l
    WHERE l.pid = w.pid AND NOT l.granted AND l.waitstart IS NOT NULL) AS wait_sec` : "NULL::bigint AS wait_sec";
  return `SELECT
  w.pid AS waiting_pid,
  w.datname AS waiting_db,
  w.usename AS waiting_user,
  w.application_name AS waiting_app,
  w.state AS waiting_state,
  w.wait_event_type,
  w.wait_event,
  ${waitSecColumn},
  EXTRACT(EPOCH FROM now() - w.xact_start)::bigint AS waiting_tx_sec,
  EXTRACT(EPOCH FROM now() - w.query_start)::bigint AS waiting_query_sec,
  array_to_string(pg_blocking_pids(w.pid), ',') AS blocking_pids
FROM pg_stat_activity w
WHERE w.wait_event_type = 'Lock'
  AND w.pid <> pg_backend_pid()
ORDER BY waiting_query_sec DESC NULLS LAST
LIMIT 20`;
}
function buildPostgresReplicationQuery(isStandby) {
  if (isStandby) {
    return `SELECT
  pg_last_wal_receive_lsn() = pg_last_wal_replay_lsn() AS caught_up,
  CASE WHEN pg_last_wal_receive_lsn() = pg_last_wal_replay_lsn() THEN 0
       ELSE EXTRACT(EPOCH FROM now() - pg_last_xact_replay_timestamp()) END AS replay_lag_sec,
  pg_is_wal_replay_paused() AS replay_paused
WHERE pg_is_in_recovery()`;
  }
  return `SELECT
  application_name,
  client_addr::text AS client_addr,
  state,
  sync_state,
  pg_wal_lsn_diff(pg_current_wal_lsn(), sent_lsn)::bigint AS sent_lag_bytes,
  pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn)::bigint AS replay_lag_bytes,
  EXTRACT(EPOCH FROM replay_lag) AS replay_lag_sec
FROM pg_stat_replication
LIMIT 50`;
}
function parsePostgresCore(result) {
  const record = firstRecord(result);
  const limitations = [];
  const truncated = resultTruncated(result);
  const metrics = {
    response_ms: resultExecutionMs(result),
    uptime_sec: null,
    connections_used: null,
    connections_max: null,
    sessions_active: null,
    sessions_idle: null,
    sessions_idle_in_tx: null,
    longest_tx_sec: null,
    longest_query_sec: null,
    lock_waiters: null
  };
  const counters = emptyCounterSample();
  let longestLockWaitSec = null;
  let longestIdleInTxSec = null;
  if (!record) {
    if (truncated) limitations.push(LIMITATION_CODES.resultTruncated);
    return {
      metrics,
      counters,
      capabilities: {
        engine: "postgres",
        versionText: null,
        version: null,
        isStandby: null,
        pgStatStatements: {
          scope: "connected_database",
          installed: false,
          schema: null,
          preloaded: null,
          usable: false
        },
        performanceSchemaEnabled: null,
        slowQueriesUsable: false,
        limitations: [...limitations]
      },
      limitations,
      selfExcluded: true,
      longestLockWaitSec: null,
      longestIdleInTxSec: null,
      truncated
    };
  }
  const versionNum = toNumber(record.server_version_num);
  const versionText = toStringValue(record.version_text);
  const version = parsePostgresVersionNum(versionNum) ?? parseVersionText(versionText);
  const preloadRaw = toStringValue(record.preload_libraries) ?? "";
  const preloadList = preloadRaw.split(",").map((item) => item.trim().replace(/^"|"$/g, "")).filter((item) => item !== "");
  const preloaded = preloadList.includes("pg_stat_statements");
  const schema = toStringValue(record.pg_stat_statements_schema);
  const installed = schema !== null;
  const usable = installed && preloaded;
  if (!installed) {
    limitations.push(LIMITATION_CODES.pgStatStatementsMissing);
  } else if (!preloaded) {
    limitations.push(LIMITATION_CODES.pgStatStatementsNotPreloaded);
  }
  const isStandby = toBoolean(record.is_standby);
  const uptimeSec = toNumber(record.uptime_sec);
  const maxConnections = toNumber(record.max_connections);
  const hiddenSessions = toNumber(record.hidden_sessions) ?? 0;
  const numbackends = toNumber(record.numbackends);
  const clientBackends = toNumber(record.client_backends);
  metrics.uptime_sec = uptimeSec;
  metrics.connections_max = maxConnections;
  if (hiddenSessions > 0) {
    limitations.push(LIMITATION_CODES.pgSessionDetailsRestricted);
    metrics.connections_used = numbackends !== null ? Math.max(numbackends - 1, 0) : null;
    metrics.sessions_active = null;
    metrics.sessions_idle = null;
    metrics.sessions_idle_in_tx = null;
    metrics.longest_tx_sec = null;
    metrics.longest_query_sec = null;
    metrics.lock_waiters = null;
  } else {
    metrics.connections_used = clientBackends !== null ? Math.max(clientBackends - 1, 0) : numbackends !== null ? Math.max(numbackends - 1, 0) : null;
    metrics.sessions_active = toNumber(record.active);
    metrics.sessions_idle = toNumber(record.idle);
    metrics.sessions_idle_in_tx = toNumber(record.idle_in_tx);
    metrics.longest_tx_sec = toNumber(record.longest_tx_sec);
    metrics.longest_query_sec = toNumber(record.longest_query_sec);
    metrics.lock_waiters = toNumber(record.lock_waiters);
    longestLockWaitSec = toNumber(record.longest_lock_wait_sec);
    longestIdleInTxSec = toNumber(record.longest_idle_in_tx_sec);
  }
  counters.uptimeSec = uptimeSec;
  counters.commits = toNumber(record.xact_commit);
  counters.rollbacks = toNumber(record.xact_rollback);
  counters.queryCalls = toNumber(record.statement_calls);
  counters.cacheHits = toNumber(record.blks_hit);
  counters.cacheMisses = toNumber(record.blks_read);
  counters.tempFiles = toNumber(record.temp_files);
  counters.tempBytes = toNumber(record.temp_bytes);
  counters.deadlocks = toNumber(record.deadlocks);
  counters.statsReset = toStringValue(record.stats_reset);
  if (truncated) limitations.push(LIMITATION_CODES.resultTruncated);
  const capabilities = {
    engine: "postgres",
    versionText,
    version,
    isStandby,
    pgStatStatements: {
      scope: "connected_database",
      installed,
      schema,
      preloaded,
      usable
    },
    performanceSchemaEnabled: null,
    slowQueriesUsable: usable,
    limitations: [...limitations]
  };
  return {
    metrics,
    counters,
    capabilities,
    limitations,
    selfExcluded: true,
    longestLockWaitSec,
    longestIdleInTxSec,
    truncated
  };
}
function parsePostgresSlowQueries(result) {
  const entries = [];
  let filteredOut = 0;
  for (const record of toRecords(result)) {
    const template = sanitizeSlowQueryTemplate(
      toStringValue(record.query_text) ?? "",
      { engine: "postgres" }
    );
    if (template === null) {
      filteredOut += 1;
      continue;
    }
    const queryIdValue = record.queryid;
    entries.push({
      queryId: queryIdValue === null || queryIdValue === void 0 ? null : String(queryIdValue),
      digest: null,
      template,
      databaseName: toStringValue(record.database_name),
      schemaName: null,
      calls: toNumber(record.calls),
      totalTimeMs: toNumber(record.total_exec_time),
      meanTimeMs: toNumber(record.mean_exec_time),
      maxTimeMs: toNumber(record.max_exec_time),
      rows: toNumber(record.rows),
      rowsExamined: null,
      rowsSent: null,
      blocksHit: toNumber(record.shared_blks_hit),
      blocksRead: toNumber(record.shared_blks_read),
      tempBlocksWritten: toNumber(record.temp_blks_written),
      tempDiskTables: null,
      noIndexUsed: null,
      errors: null,
      firstSeen: null,
      lastSeen: null
    });
  }
  const truncated = resultTruncated(result);
  return {
    entries,
    filteredOut,
    truncated,
    limitations: truncated ? [LIMITATION_CODES.resultTruncated] : []
  };
}
function parsePostgresDatabaseCapacity(result) {
  const databases = [];
  let summaryTotal = null;
  let skippedDatabases = 0;
  for (const record of toRecords(result)) {
    const kind = (toStringValue(record.kind) ?? "").toLowerCase();
    if (kind === "database") {
      const name = toStringValue(record.database_name);
      const sizeBytes = toNumber(record.size_bytes);
      if (name === null || sizeBytes === null) continue;
      databases.push({
        name,
        sizeBytes,
        freeBytes: null,
        tableCount: null,
        isCurrent: toBoolean(record.is_current)
      });
    } else if (kind === "summary") {
      summaryTotal = toNumber(record.size_bytes);
      skippedDatabases = toNumber(record.skipped_databases) ?? 0;
    }
  }
  const totalSizeBytes = summaryTotal !== null ? summaryTotal : databases.length > 0 ? databases.reduce((sum, entry) => sum + entry.sizeBytes, 0) : null;
  const truncated = resultTruncated(result);
  const limitations = [];
  if (skippedDatabases > 0) {
    limitations.push(LIMITATION_CODES.databaseSizeRestricted);
  }
  if (truncated) {
    limitations.push(LIMITATION_CODES.resultTruncated);
  }
  return {
    metrics: { total_size_bytes: totalSizeBytes },
    totalSizeBytes,
    databases,
    skippedDatabases,
    truncated,
    limitations
  };
}
function parsePostgresTableCapacity(result) {
  const tables = [];
  for (const record of toRecords(result)) {
    const schema = toStringValue(record.schema_name);
    const table = toStringValue(record.table_name);
    const totalBytes = toNumber(record.total_bytes);
    if (schema === null || table === null || totalBytes === null) continue;
    const deadPct = toNumber(record.dead_pct);
    tables.push({
      database: toStringValue(record.database_name),
      schema,
      table,
      totalBytes,
      dataBytes: toNumber(record.table_bytes),
      indexBytes: toNumber(record.index_bytes),
      freeBytes: null,
      estimatedRows: toNumber(record.est_rows),
      deadRows: toNumber(record.dead_rows),
      deadRatio: deadPct === null ? null : deadPct / 100,
      lastVacuum: toStringValue(record.last_vacuum),
      lastAnalyze: toStringValue(record.last_analyze),
      engine: null
    });
  }
  const truncated = resultTruncated(result);
  return {
    tables,
    truncated,
    limitations: truncated ? [LIMITATION_CODES.resultTruncated] : []
  };
}
function parsePidList(value) {
  const text = toStringValue(value);
  if (!text) return [];
  return text.split(",").map((part) => toNumber(part)).filter((part) => part !== null);
}
function parsePostgresLockChains(result) {
  const entries = [];
  for (const record of toRecords(result)) {
    entries.push({
      waitingPid: toNumber(record.waiting_pid),
      waitingThread: null,
      waitingTrxId: null,
      waitingUser: toStringValue(record.waiting_user),
      waitingDatabase: toStringValue(record.waiting_db),
      waitingApplication: toStringValue(record.waiting_app),
      waitingState: toStringValue(record.waiting_state),
      waitingSchema: null,
      waitingTable: null,
      waitingLockMode: null,
      waitEventType: toStringValue(record.wait_event_type),
      waitEvent: toStringValue(record.wait_event),
      waitSec: toNumber(record.wait_sec),
      waitingTxSec: toNumber(record.waiting_tx_sec),
      blockingPids: parsePidList(record.blocking_pids),
      blockingThread: null,
      blockingTrxId: null,
      blockingTxSec: null
    });
  }
  const truncated = resultTruncated(result);
  return {
    entries,
    truncated,
    limitations: truncated ? [LIMITATION_CODES.resultTruncated] : []
  };
}
function parsePostgresReplication(result, isStandby) {
  const truncated = resultTruncated(result);
  const limitations = truncated ? [LIMITATION_CODES.resultTruncated] : [];
  const entries = [];
  if (isStandby) {
    const record = firstRecord(result);
    if (!record) {
      return {
        metrics: { replication_lag_sec: null },
        configured: false,
        isStandby: true,
        state: "not_configured",
        lagSec: null,
        entries: [],
        truncated,
        limitations
      };
    }
    const caughtUp = toBoolean(record.caught_up);
    const replayPaused = toBoolean(record.replay_paused);
    const lagSec2 = toNumber(record.replay_lag_sec);
    entries.push({
      channel: null,
      applicationName: null,
      state: caughtUp === true ? "caught_up" : "replaying",
      syncState: null,
      ioRunning: null,
      sqlRunning: null,
      stopped: false,
      lagSec: lagSec2,
      sentLagBytes: null,
      replayLagBytes: null,
      caughtUp,
      replayPaused,
      ioError: false,
      sqlError: false
    });
    return {
      metrics: { replication_lag_sec: lagSec2 },
      configured: true,
      isStandby: true,
      state: "standby",
      lagSec: lagSec2,
      entries,
      truncated,
      limitations
    };
  }
  for (const record of toRecords(result)) {
    const lagSec2 = toNumber(record.replay_lag_sec);
    entries.push({
      channel: null,
      applicationName: toStringValue(record.application_name),
      state: toStringValue(record.state),
      syncState: toStringValue(record.sync_state),
      ioRunning: null,
      sqlRunning: null,
      stopped: false,
      lagSec: lagSec2,
      sentLagBytes: toNumber(record.sent_lag_bytes),
      replayLagBytes: toNumber(record.replay_lag_bytes),
      caughtUp: null,
      replayPaused: null,
      ioError: false,
      sqlError: false
    });
  }
  const configured = entries.length > 0;
  const numericLags = entries.map((entry) => entry.lagSec).filter((value) => value !== null);
  const lagSec = numericLags.length > 0 ? Math.max(...numericLags) : null;
  return {
    metrics: { replication_lag_sec: lagSec },
    configured,
    isStandby: false,
    state: configured ? "replicating" : "not_configured",
    lagSec,
    entries,
    truncated,
    limitations
  };
}

// src/metrics/mysql-metrics.ts
function processlistTable(engine, version) {
  return prefersPerformanceSchemaProcesslist(engine, version) ? "performance_schema.processlist" : "information_schema.processlist";
}
function userFilter(alias = "") {
  const prefix = alias ? `${alias}.` : "";
  return `${prefix}COMMAND <> 'Daemon' AND COALESCE(${prefix}\`USER\`, '') <> 'system user'`;
}
function buildMySqlCoreQuery(engine, version = null) {
  const processlist = processlistTable(engine, version);
  const deadlocksExpr = isMysqlErrorSummarySupported(engine, version) ? "(SELECT COALESCE(SUM_ERROR_RAISED, 0) FROM performance_schema.events_errors_summary_global_by_error WHERE ERROR_NUMBER = 1213)" : "(SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Innodb_deadlocks')";
  return `SELECT
  @@version AS version_text,
  @@performance_schema AS performance_schema_enabled,
  @@max_connections AS max_connections,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Uptime') AS uptime_sec,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Threads_connected') AS threads_connected,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Threads_running') AS threads_running,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Max_used_connections') AS max_used_connections,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Connections') AS connections_total,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Questions') AS questions,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Queries') AS queries,
  (SELECT COUNT_STAR FROM performance_schema.events_statements_summary_global_by_event_name WHERE EVENT_NAME = 'statement/sql/commit') AS com_commit,
  (SELECT COUNT_STAR FROM performance_schema.events_statements_summary_global_by_event_name WHERE EVENT_NAME = 'statement/sql/rollback') AS com_rollback,
  ${deadlocksExpr} AS deadlocks,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Innodb_buffer_pool_read_requests') AS bp_read_requests,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Innodb_buffer_pool_reads') AS bp_reads,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Innodb_row_lock_current_waits') AS row_lock_current_waits,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Created_tmp_tables') AS created_tmp_tables,
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Created_tmp_disk_tables') AS created_tmp_disk_tables,
  (SELECT COUNT(*) FROM ${processlist} WHERE ID <> CONNECTION_ID() AND ${userFilter()}) AS visible_other_threads,
  (SELECT COUNT(*) FROM ${processlist} WHERE ID <> CONNECTION_ID() AND COMMAND = 'Sleep' AND COALESCE(\`USER\`, '') <> 'system user') AS idle_threads,
  (SELECT COUNT(*) FROM ${processlist} WHERE ID <> CONNECTION_ID() AND COMMAND NOT IN ('Sleep', 'Daemon') AND COALESCE(\`USER\`, '') <> 'system user') AS active_threads,
  (SELECT COALESCE(MAX(TIME), 0) FROM ${processlist} WHERE ID <> CONNECTION_ID() AND COMMAND NOT IN ('Sleep', 'Daemon') AND COALESCE(\`USER\`, '') <> 'system user') AS longest_query_sec,
  (SELECT COALESCE(MAX(TIMESTAMPDIFF(SECOND, trx_wait_started, NOW())), 0) FROM information_schema.innodb_trx WHERE trx_state = 'LOCK WAIT' AND trx_mysql_thread_id <> CONNECTION_ID()) AS longest_lock_wait_sec,
  (SELECT COALESCE(MAX(p.TIME), 0) FROM information_schema.innodb_trx t JOIN ${processlist} p ON p.ID = t.trx_mysql_thread_id WHERE t.trx_mysql_thread_id <> CONNECTION_ID() AND p.COMMAND = 'Sleep' AND COALESCE(p.\`USER\`, '') <> 'system user') AS longest_idle_in_trx_sec,
  (SELECT COUNT(*) FROM information_schema.innodb_trx WHERE trx_mysql_thread_id <> CONNECTION_ID()) AS open_trx,
  (SELECT COUNT(*) FROM information_schema.innodb_trx WHERE trx_state = 'LOCK WAIT' AND trx_mysql_thread_id <> CONNECTION_ID()) AS lock_wait_trx,
  (SELECT COALESCE(MAX(TIMESTAMPDIFF(SECOND, trx_started, NOW())), 0) FROM information_schema.innodb_trx WHERE trx_mysql_thread_id <> CONNECTION_ID()) AS longest_trx_sec,
  (SELECT COUNT(*) FROM information_schema.innodb_trx t JOIN ${processlist} p ON p.ID = t.trx_mysql_thread_id WHERE t.trx_mysql_thread_id <> CONNECTION_ID() AND p.COMMAND = 'Sleep' AND COALESCE(p.\`USER\`, '') <> 'system user') AS idle_in_trx`;
}
function buildMySqlShowStatusQuery() {
  return `SHOW GLOBAL STATUS WHERE Variable_name IN (
  'Uptime','Threads_connected','Threads_running','Max_used_connections','Connections',
  'Questions','Queries','Com_commit','Com_rollback',
  'Innodb_buffer_pool_read_requests','Innodb_buffer_pool_reads',
  'Innodb_row_lock_current_waits','Innodb_deadlocks',
  'Created_tmp_tables','Created_tmp_disk_tables'
)`;
}
function buildMySqlSessionSnapshotQuery(options = {}) {
  const includeTrx = options.includeInnodbTrx === true;
  const trxColumns = includeTrx ? `,
  (SELECT COUNT(*) FROM information_schema.innodb_trx WHERE trx_mysql_thread_id <> CONNECTION_ID()) AS open_trx,
  (SELECT COUNT(*) FROM information_schema.innodb_trx WHERE trx_state = 'LOCK WAIT' AND trx_mysql_thread_id <> CONNECTION_ID()) AS lock_wait_trx,
  (SELECT COALESCE(MAX(TIMESTAMPDIFF(SECOND, trx_started, NOW())), 0) FROM information_schema.innodb_trx WHERE trx_mysql_thread_id <> CONNECTION_ID()) AS longest_trx_sec,
  (SELECT COUNT(*) FROM information_schema.innodb_trx t JOIN information_schema.processlist p ON p.ID = t.trx_mysql_thread_id WHERE t.trx_mysql_thread_id <> CONNECTION_ID() AND p.COMMAND = 'Sleep' AND COALESCE(p.\`USER\`, '') <> 'system user') AS idle_in_trx,
  (SELECT COALESCE(MAX(TIMESTAMPDIFF(SECOND, trx_wait_started, NOW())), 0) FROM information_schema.innodb_trx WHERE trx_state = 'LOCK WAIT' AND trx_mysql_thread_id <> CONNECTION_ID()) AS longest_lock_wait_sec,
  (SELECT COALESCE(MAX(p.TIME), 0) FROM information_schema.innodb_trx t JOIN information_schema.processlist p ON p.ID = t.trx_mysql_thread_id WHERE t.trx_mysql_thread_id <> CONNECTION_ID() AND p.COMMAND = 'Sleep' AND COALESCE(p.\`USER\`, '') <> 'system user') AS longest_idle_in_trx_sec` : "";
  return `SELECT
  @@version AS version_text,
  @@performance_schema AS performance_schema_enabled,
  @@max_connections AS max_connections,
  (SELECT COUNT(*) FROM information_schema.processlist WHERE ID <> CONNECTION_ID() AND ${userFilter()}) AS visible_other_threads,
  (SELECT COUNT(*) FROM information_schema.processlist WHERE ID <> CONNECTION_ID() AND COMMAND = 'Sleep' AND COALESCE(\`USER\`, '') <> 'system user') AS idle_threads,
  (SELECT COUNT(*) FROM information_schema.processlist WHERE ID <> CONNECTION_ID() AND COMMAND NOT IN ('Sleep', 'Daemon') AND COALESCE(\`USER\`, '') <> 'system user') AS active_threads,
  (SELECT COALESCE(MAX(TIME), 0) FROM information_schema.processlist WHERE ID <> CONNECTION_ID() AND COMMAND NOT IN ('Sleep', 'Daemon') AND COALESCE(\`USER\`, '') <> 'system user') AS longest_query_sec${trxColumns}`;
}
function buildMySqlSlowQueriesQuery(engine) {
  const maxColumn = engine === "mariadb" ? "" : "  ROUND(MAX_TIMER_WAIT / 1e12, 3) AS max_latency_sec,\n";
  return `SELECT
  SCHEMA_NAME AS schema_name,
  DIGEST AS digest,
  LEFT(DIGEST_TEXT, 300) AS digest_text,
  COUNT_STAR AS exec_count,
  ROUND(SUM_TIMER_WAIT / 1e12, 3) AS total_latency_sec,
  ROUND(AVG_TIMER_WAIT / 1e12, 3) AS avg_latency_sec,
${maxColumn}  SUM_ROWS_EXAMINED AS rows_examined,
  SUM_ROWS_SENT AS rows_sent,
  SUM_NO_INDEX_USED AS no_index_used,
  SUM_CREATED_TMP_DISK_TABLES AS tmp_disk_tables,
  SUM_ERRORS AS errors,
  FIRST_SEEN,
  LAST_SEEN
FROM performance_schema.events_statements_summary_by_digest
WHERE DIGEST IS NOT NULL
  AND DIGEST_TEXT IS NOT NULL
  AND DIGEST_TEXT NOT LIKE '%performance_schema%'
  AND (DIGEST_TEXT LIKE 'SELECT %' OR DIGEST_TEXT LIKE 'INSERT %' OR DIGEST_TEXT LIKE 'UPDATE %' OR DIGEST_TEXT LIKE 'DELETE %' OR DIGEST_TEXT LIKE 'REPLACE %' OR DIGEST_TEXT LIKE 'WITH %')
ORDER BY SUM_TIMER_WAIT DESC
LIMIT 20`;
}
function buildMySqlCapacityQuery() {
  return `SELECT * FROM (
  SELECT
    'database' AS kind,
    d.schema_name,
    NULL AS table_name,
    d.size_bytes,
    NULL AS data_bytes,
    NULL AS index_bytes,
    d.free_bytes,
    NULL AS est_rows,
    NULL AS engine,
    d.table_count
  FROM (
    SELECT
      TABLE_SCHEMA AS schema_name,
      SUM(DATA_LENGTH + INDEX_LENGTH) AS size_bytes,
      SUM(DATA_FREE) AS free_bytes,
      COUNT(*) AS table_count
    FROM information_schema.tables
    WHERE TABLE_SCHEMA NOT IN ('mysql', 'information_schema', 'performance_schema', 'sys')
    GROUP BY TABLE_SCHEMA
    ORDER BY SUM(DATA_LENGTH + INDEX_LENGTH) DESC
  ) d
  UNION ALL
  SELECT
    'table' AS kind,
    t.TABLE_SCHEMA AS schema_name,
    t.TABLE_NAME AS table_name,
    t.DATA_LENGTH + t.INDEX_LENGTH AS size_bytes,
    t.DATA_LENGTH AS data_bytes,
    t.INDEX_LENGTH AS index_bytes,
    t.DATA_FREE AS free_bytes,
    t.TABLE_ROWS AS est_rows,
    t.ENGINE AS engine,
    NULL AS table_count
  FROM (
    SELECT TABLE_SCHEMA, TABLE_NAME, DATA_LENGTH, INDEX_LENGTH, DATA_FREE, TABLE_ROWS, ENGINE
    FROM information_schema.tables
    WHERE TABLE_SCHEMA NOT IN ('mysql', 'information_schema', 'performance_schema', 'sys')
    ORDER BY DATA_LENGTH + INDEX_LENGTH DESC
    LIMIT 30
  ) t
) combined
ORDER BY kind, size_bytes DESC`;
}
function buildMySqlLockChainQuery(engine, version = null) {
  if (isMysqlDataLockWaitsSupported(engine, version)) {
    return `SELECT
  r.trx_id AS waiting_trx_id,
  r.trx_mysql_thread_id AS waiting_thread,
  TIMESTAMPDIFF(SECOND, r.trx_wait_started, NOW()) AS wait_sec,
  rl.OBJECT_SCHEMA AS waiting_schema,
  rl.OBJECT_NAME AS waiting_table,
  b.trx_id AS blocking_trx_id,
  b.trx_mysql_thread_id AS blocking_thread,
  TIMESTAMPDIFF(SECOND, b.trx_started, NOW()) AS blocking_trx_sec
FROM performance_schema.data_lock_waits w
JOIN information_schema.innodb_trx r ON r.trx_id = w.REQUESTING_ENGINE_TRANSACTION_ID
JOIN information_schema.innodb_trx b ON b.trx_id = w.BLOCKING_ENGINE_TRANSACTION_ID
LEFT JOIN performance_schema.data_locks rl ON rl.ENGINE_LOCK_ID = w.REQUESTING_ENGINE_LOCK_ID
ORDER BY wait_sec DESC
LIMIT 20`;
  }
  return `SELECT
  r.trx_id AS waiting_trx_id,
  r.trx_mysql_thread_id AS waiting_thread,
  TIMESTAMPDIFF(SECOND, r.trx_wait_started, NOW()) AS wait_sec,
  rl.lock_table AS waiting_table,
  rl.lock_mode AS waiting_lock_mode,
  b.trx_id AS blocking_trx_id,
  b.trx_mysql_thread_id AS blocking_thread,
  TIMESTAMPDIFF(SECOND, b.trx_started, NOW()) AS blocking_trx_sec
FROM information_schema.innodb_lock_waits w
JOIN information_schema.innodb_trx r ON r.trx_id = w.requesting_trx_id
JOIN information_schema.innodb_trx b ON b.trx_id = w.blocking_trx_id
LEFT JOIN information_schema.innodb_locks rl ON rl.lock_id = w.requested_lock_id
ORDER BY wait_sec DESC
LIMIT 20`;
}
function buildMySqlReplicationQuery(engine, version = null) {
  return isMysqlReplicaStatusSupported(engine, version) ? "SHOW REPLICA STATUS" : "SHOW SLAVE STATUS";
}
function parseMySqlCore(result, engine) {
  const record = firstRecord(result);
  const limitations = [];
  const truncated = resultTruncated(result);
  const metrics = {
    response_ms: resultExecutionMs(result),
    uptime_sec: null,
    connections_used: null,
    connections_max: null,
    sessions_active: null,
    sessions_idle: null,
    sessions_idle_in_tx: null,
    longest_tx_sec: null,
    longest_query_sec: null,
    lock_waiters: null
  };
  const counters = emptyCounterSample();
  let longestLockWaitSec = null;
  let longestIdleInTxSec = null;
  if (!record) {
    if (truncated) limitations.push(LIMITATION_CODES.resultTruncated);
    return {
      metrics,
      counters,
      capabilities: {
        engine,
        versionText: null,
        version: null,
        isStandby: null,
        pgStatStatements: null,
        performanceSchemaEnabled: null,
        slowQueriesUsable: false,
        limitations: [...limitations]
      },
      limitations,
      selfExcluded: true,
      longestLockWaitSec: null,
      longestIdleInTxSec: null,
      truncated
    };
  }
  const versionText = toStringValue(record.version_text);
  const version = parseVersionText(versionText);
  const detectedEngine = detectMySqlEngine(versionText, engine);
  const performanceSchemaEnabled = toBoolean(
    record.performance_schema_enabled
  );
  if (performanceSchemaEnabled === false) {
    limitations.push(LIMITATION_CODES.performanceSchemaDisabled);
  }
  const threadsConnected = toNumber(record.threads_connected);
  const uptimeSec = toNumber(record.uptime_sec);
  metrics.uptime_sec = uptimeSec;
  metrics.connections_max = toNumber(record.max_connections);
  metrics.connections_used = threadsConnected !== null ? Math.max(threadsConnected - 1, 0) : null;
  metrics.sessions_active = toNumber(record.active_threads);
  metrics.sessions_idle = toNumber(record.idle_threads);
  metrics.sessions_idle_in_tx = toNumber(record.idle_in_trx);
  metrics.longest_query_sec = toNumber(record.longest_query_sec);
  metrics.longest_tx_sec = toNumber(record.longest_trx_sec);
  longestLockWaitSec = toNumber(record.longest_lock_wait_sec);
  longestIdleInTxSec = toNumber(record.longest_idle_in_trx_sec);
  const lockWaitTrx = toNumber(record.lock_wait_trx);
  const rowLockWaits = toNumber(record.row_lock_current_waits);
  metrics.lock_waiters = lockWaitTrx !== null ? lockWaitTrx : rowLockWaits;
  const readRequests = toNumber(record.bp_read_requests);
  const reads = toNumber(record.bp_reads);
  counters.uptimeSec = uptimeSec;
  counters.commits = toNumber(record.com_commit);
  counters.rollbacks = toNumber(record.com_rollback);
  counters.queryCalls = toNumber(record.questions);
  counters.cacheHits = readRequests !== null && reads !== null ? Math.max(readRequests - reads, 0) : null;
  counters.cacheMisses = reads;
  counters.tmpTables = toNumber(record.created_tmp_tables);
  counters.tmpDiskTables = toNumber(record.created_tmp_disk_tables);
  counters.deadlocks = toNumber(record.deadlocks);
  if (counters.deadlocks === null) {
    limitations.push(LIMITATION_CODES.deadlocksCounterUnavailable);
  }
  if (truncated) limitations.push(LIMITATION_CODES.resultTruncated);
  const capabilities = {
    engine: detectedEngine,
    versionText,
    version,
    isStandby: null,
    pgStatStatements: null,
    performanceSchemaEnabled,
    slowQueriesUsable: performanceSchemaEnabled === true,
    limitations: [...limitations]
  };
  return {
    metrics,
    counters,
    capabilities,
    limitations,
    selfExcluded: true,
    longestLockWaitSec,
    longestIdleInTxSec,
    truncated
  };
}
function needsMySqlShowFallback(parsed) {
  return parsed.capabilities.performanceSchemaEnabled === false || parsed.counters.commits === null || parsed.counters.queryCalls === null;
}
function parseMySqlShowStatus(result) {
  const variables = /* @__PURE__ */ new Map();
  for (const record of toRecords(result)) {
    const name = toStringValue(record.variable_name);
    if (name) {
      variables.set(name.toLowerCase(), record.value);
    }
  }
  const variableNumber = (name) => toNumber(variables.get(name.toLowerCase()));
  const limitations = [];
  const truncated = resultTruncated(result);
  const threadsConnected = variableNumber("Threads_connected");
  const uptime = variableNumber("Uptime");
  const readRequests = variableNumber("Innodb_buffer_pool_read_requests");
  const reads = variableNumber("Innodb_buffer_pool_reads");
  const deadlocks = variableNumber("Innodb_deadlocks");
  if (deadlocks === null) {
    limitations.push(LIMITATION_CODES.deadlocksCounterUnavailable);
  }
  if (truncated) limitations.push(LIMITATION_CODES.resultTruncated);
  const metrics = {
    response_ms: resultExecutionMs(result),
    uptime_sec: uptime,
    connections_used: threadsConnected !== null ? Math.max(threadsConnected - 1, 0) : null,
    connections_max: null,
    sessions_active: null,
    sessions_idle: null,
    sessions_idle_in_tx: null,
    longest_tx_sec: null,
    longest_query_sec: null,
    lock_waiters: variableNumber("Innodb_row_lock_current_waits")
  };
  const counters = emptyCounterSample();
  counters.uptimeSec = uptime;
  counters.commits = variableNumber("Com_commit");
  counters.rollbacks = variableNumber("Com_rollback");
  counters.queryCalls = variableNumber("Questions");
  counters.cacheHits = readRequests !== null && reads !== null ? Math.max(readRequests - reads, 0) : null;
  counters.cacheMisses = reads;
  counters.tmpTables = variableNumber("Created_tmp_tables");
  counters.tmpDiskTables = variableNumber("Created_tmp_disk_tables");
  counters.deadlocks = deadlocks;
  return {
    metrics,
    counters,
    responseMs: resultExecutionMs(result),
    threadsConnected,
    truncated,
    limitations
  };
}
function parseMySqlSessionSnapshot(result, engine) {
  const record = firstRecord(result);
  const truncated = resultTruncated(result);
  const limitations = [];
  if (!record) {
    if (truncated) limitations.push(LIMITATION_CODES.resultTruncated);
    return {
      metrics: {
        response_ms: resultExecutionMs(result),
        sessions_active: null,
        sessions_idle: null,
        sessions_idle_in_tx: null,
        longest_tx_sec: null,
        longest_query_sec: null,
        lock_waiters: null
      },
      capabilities: {
        engine,
        versionText: null,
        version: null,
        isStandby: null,
        pgStatStatements: null,
        performanceSchemaEnabled: null,
        slowQueriesUsable: false,
        limitations: [...limitations]
      },
      responseMs: resultExecutionMs(result),
      visibleOtherThreads: null,
      maxConnections: null,
      lockWaitTrx: null,
      longestTxSec: null,
      longestLockWaitSec: null,
      longestIdleInTxSec: null,
      truncated,
      limitations
    };
  }
  const versionText = toStringValue(record.version_text);
  const version = parseVersionText(versionText);
  const detectedEngine = detectMySqlEngine(versionText, engine);
  const performanceSchemaEnabled = toBoolean(
    record.performance_schema_enabled
  );
  if (performanceSchemaEnabled === false) {
    limitations.push(LIMITATION_CODES.performanceSchemaDisabled);
  }
  const hasTrxColumns = "open_trx" in record || "longest_trx_sec" in record || "idle_in_trx" in record;
  if (!hasTrxColumns) {
    limitations.push(LIMITATION_CODES.sessionTxDetailsUnavailable);
  }
  if (truncated) limitations.push(LIMITATION_CODES.resultTruncated);
  const lockWaitTrx = toNumber(record.lock_wait_trx);
  const longestLockWaitSec = hasTrxColumns ? toNumber(record.longest_lock_wait_sec) : null;
  const longestIdleInTxSec = hasTrxColumns ? toNumber(record.longest_idle_in_trx_sec) : null;
  const metrics = {
    response_ms: resultExecutionMs(result),
    sessions_active: toNumber(record.active_threads),
    sessions_idle: toNumber(record.idle_threads),
    sessions_idle_in_tx: hasTrxColumns ? toNumber(record.idle_in_trx) : null,
    longest_tx_sec: hasTrxColumns ? toNumber(record.longest_trx_sec) : null,
    longest_query_sec: toNumber(record.longest_query_sec),
    lock_waiters: lockWaitTrx
  };
  const capabilities = {
    engine: detectedEngine,
    versionText,
    version,
    isStandby: null,
    pgStatStatements: null,
    performanceSchemaEnabled,
    slowQueriesUsable: performanceSchemaEnabled === true,
    limitations: [...limitations]
  };
  return {
    metrics,
    capabilities,
    responseMs: resultExecutionMs(result),
    visibleOtherThreads: toNumber(record.visible_other_threads),
    maxConnections: toNumber(record.max_connections),
    lockWaitTrx,
    longestTxSec: hasTrxColumns ? toNumber(record.longest_trx_sec) : null,
    longestLockWaitSec,
    longestIdleInTxSec,
    truncated,
    limitations
  };
}
function combineMySqlDegradedCore(show, session) {
  const limitationSet = /* @__PURE__ */ new Set([
    ...show.limitations,
    ...session.limitations
  ]);
  const metrics = {
    ...show.metrics,
    ...session.metrics
  };
  metrics.response_ms = show.responseMs ?? session.responseMs;
  metrics.connections_max = session.maxConnections;
  metrics.lock_waiters = session.lockWaitTrx ?? show.metrics.lock_waiters ?? null;
  const restricted = session.visibleOtherThreads !== null && show.threadsConnected !== null && session.visibleOtherThreads < Math.max(show.threadsConnected - 2, 0);
  let longestLockWaitSec = session.longestLockWaitSec ?? null;
  let longestIdleInTxSec = session.longestIdleInTxSec ?? null;
  if (restricted) {
    limitationSet.add(LIMITATION_CODES.processPrivilegeMissing);
    metrics.sessions_active = null;
    metrics.sessions_idle = null;
    metrics.sessions_idle_in_tx = null;
    metrics.longest_query_sec = null;
    longestLockWaitSec = null;
    longestIdleInTxSec = null;
  }
  const limitations = Array.from(limitationSet);
  const capabilities = {
    ...session.capabilities,
    limitations: [...limitations]
  };
  const truncated = show.truncated || session.truncated;
  return {
    metrics,
    counters: { ...show.counters, uptimeSec: show.counters.uptimeSec },
    capabilities,
    limitations,
    selfExcluded: true,
    longestLockWaitSec,
    longestIdleInTxSec,
    truncated
  };
}
function parseMySqlSlowQueries(result, engine = "mysql") {
  const entries = [];
  let filteredOut = 0;
  for (const record of toRecords(result)) {
    const template = sanitizeSlowQueryTemplate(
      toStringValue(record.digest_text) ?? "",
      { engine }
    );
    if (template === null) {
      filteredOut += 1;
      continue;
    }
    const totalSec = toNumber(record.total_latency_sec);
    const avgSec = toNumber(record.avg_latency_sec);
    const maxSec = toNumber(record.max_latency_sec);
    const schemaName = toStringValue(record.schema_name);
    entries.push({
      queryId: null,
      digest: toStringValue(record.digest),
      template,
      databaseName: schemaName,
      schemaName,
      calls: toNumber(record.exec_count),
      totalTimeMs: totalSec === null ? null : totalSec * 1e3,
      meanTimeMs: avgSec === null ? null : avgSec * 1e3,
      maxTimeMs: maxSec === null ? null : maxSec * 1e3,
      rows: null,
      rowsExamined: toNumber(record.rows_examined),
      rowsSent: toNumber(record.rows_sent),
      blocksHit: null,
      blocksRead: null,
      tempBlocksWritten: null,
      tempDiskTables: toNumber(record.tmp_disk_tables),
      noIndexUsed: toNumber(record.no_index_used),
      errors: toNumber(record.errors),
      firstSeen: toStringValue(record.first_seen),
      lastSeen: toStringValue(record.last_seen)
    });
  }
  const truncated = resultTruncated(result);
  return {
    entries,
    filteredOut,
    truncated,
    limitations: truncated ? [LIMITATION_CODES.resultTruncated] : []
  };
}
function parseMySqlCapacity(result) {
  const databases = [];
  const tables = [];
  for (const record of toRecords(result)) {
    const kind = (toStringValue(record.kind) ?? "").toLowerCase();
    if (kind === "database") {
      const name = toStringValue(record.schema_name);
      const sizeBytes = toNumber(record.size_bytes);
      if (name === null || sizeBytes === null) continue;
      databases.push({
        name,
        sizeBytes,
        freeBytes: toNumber(record.free_bytes),
        tableCount: toNumber(record.table_count),
        isCurrent: null
      });
    } else if (kind === "table") {
      const schema = toStringValue(record.schema_name);
      const table = toStringValue(record.table_name);
      const totalBytes = toNumber(record.size_bytes);
      if (schema === null || table === null || totalBytes === null) continue;
      tables.push({
        database: schema,
        schema,
        table,
        totalBytes,
        dataBytes: toNumber(record.data_bytes),
        indexBytes: toNumber(record.index_bytes),
        freeBytes: toNumber(record.free_bytes),
        estimatedRows: toNumber(record.est_rows),
        deadRows: null,
        deadRatio: null,
        lastVacuum: null,
        lastAnalyze: null,
        engine: toStringValue(record.engine)
      });
    }
  }
  const totalSizeBytes = databases.length === 0 ? null : databases.reduce((sum, entry) => sum + entry.sizeBytes, 0);
  const truncated = resultTruncated(result);
  return {
    metrics: { total_size_bytes: totalSizeBytes },
    totalSizeBytes,
    databases,
    tables,
    truncated,
    limitations: truncated ? [LIMITATION_CODES.resultTruncated] : []
  };
}
function parseMySqlLockChains(result) {
  const entries = [];
  for (const record of toRecords(result)) {
    entries.push({
      waitingPid: null,
      waitingThread: toNumber(record.waiting_thread),
      waitingTrxId: toStringValue(record.waiting_trx_id),
      waitingUser: null,
      waitingDatabase: null,
      waitingApplication: null,
      waitingState: null,
      waitingSchema: toStringValue(record.waiting_schema),
      waitingTable: toStringValue(record.waiting_table),
      waitingLockMode: toStringValue(record.waiting_lock_mode),
      waitEventType: null,
      waitEvent: null,
      waitSec: toNumber(record.wait_sec),
      waitingTxSec: null,
      blockingPids: [],
      blockingThread: toNumber(record.blocking_thread),
      blockingTrxId: toStringValue(record.blocking_trx_id),
      blockingTxSec: toNumber(record.blocking_trx_sec)
    });
  }
  const truncated = resultTruncated(result);
  return {
    entries,
    truncated,
    limitations: truncated ? [LIMITATION_CODES.resultTruncated] : []
  };
}
function pickColumn(record, names) {
  for (const name of names) {
    const value = record[name];
    if (value !== null && value !== void 0) {
      return value;
    }
  }
  return null;
}
function parseRunningState(value) {
  const text = toStringValue(value);
  if (text === null) return null;
  return text.trim().toLowerCase() === "yes";
}
function parseMySqlReplication(result) {
  const entries = [];
  for (const record of toRecords(result)) {
    const ioRunning = parseRunningState(
      pickColumn(record, ["replica_io_running", "slave_io_running"])
    );
    const sqlRunning = parseRunningState(
      pickColumn(record, ["replica_sql_running", "slave_sql_running"])
    );
    const lagSec2 = toNumber(
      pickColumn(record, [
        "seconds_behind_source",
        "seconds_behind_master"
      ])
    );
    const ioErrorText = toStringValue(record.last_io_error);
    const sqlErrorText = toStringValue(record.last_sql_error);
    entries.push({
      channel: toStringValue(
        pickColumn(record, ["channel_name", "connection_name"])
      ),
      applicationName: null,
      state: null,
      syncState: null,
      ioRunning,
      sqlRunning,
      stopped: ioRunning === false || sqlRunning === false,
      lagSec: lagSec2,
      sentLagBytes: null,
      replayLagBytes: null,
      caughtUp: null,
      replayPaused: null,
      ioError: ioErrorText !== null && ioErrorText.trim() !== "",
      sqlError: sqlErrorText !== null && sqlErrorText.trim() !== ""
    });
  }
  const truncated = resultTruncated(result);
  const limitations = truncated ? [LIMITATION_CODES.resultTruncated] : [];
  if (entries.length === 0) {
    return {
      metrics: { replication_lag_sec: null },
      configured: false,
      isStandby: false,
      state: "not_configured",
      lagSec: null,
      entries,
      truncated,
      limitations
    };
  }
  const allHealthy = entries.every(
    (entry) => entry.ioRunning === true && entry.sqlRunning === true
  );
  const numericLags = entries.map((entry) => entry.lagSec).filter((value) => value !== null);
  const lagSec = numericLags.length > 0 ? Math.max(...numericLags) : null;
  return {
    metrics: { replication_lag_sec: lagSec },
    configured: true,
    isStandby: false,
    state: allHealthy ? "replicating" : "stopped",
    lagSec,
    entries,
    truncated,
    limitations
  };
}

// src/metrics/rate-calculator.ts
var RATE_REASONS = {
  firstSample: "first_sample",
  intervalOutOfRange: "interval_out_of_range",
  uptimeDecreased: "uptime_decreased",
  statsResetChanged: "stats_reset_changed",
  counterRegressed: "counter_regressed",
  queryCallsRegressed: "query_calls_regressed"
};
var RESET_COUNTER_FIELDS = [
  "commits",
  "rollbacks",
  "cacheHits",
  "cacheMisses",
  "tmpTables",
  "tmpDiskTables",
  "tempFiles",
  "tempBytes",
  "deadlocks"
];
function nullDerivedMetrics() {
  return {
    tps: null,
    qps: null,
    rollback_ratio: null,
    cache_hit_ratio: null,
    deadlocks_delta: null,
    temp_disk_ratio: null
  };
}
function delta(previous, current, field) {
  const before = previous[field];
  const after = current[field];
  if (before === null || after === null) {
    return null;
  }
  return after - before;
}
function computeRates(previous, current, options = {}) {
  const minIntervalSec = options.minIntervalSec ?? 10;
  const maxIntervalSec = options.maxIntervalSec ?? 7200;
  const metrics = nullDerivedMetrics();
  if (previous === null) {
    return {
      status: "baseline",
      metrics,
      reasons: [RATE_REASONS.firstSample],
      regressedCounters: [],
      intervalSec: null,
      resetBaseline: true
    };
  }
  const intervalSec = (current.at - previous.at) / 1e3;
  if (!Number.isFinite(intervalSec) || intervalSec <= 0 || intervalSec < minIntervalSec || intervalSec > maxIntervalSec) {
    return {
      status: "interval_anomaly",
      metrics,
      reasons: [RATE_REASONS.intervalOutOfRange],
      regressedCounters: [],
      intervalSec: Number.isFinite(intervalSec) ? intervalSec : null,
      resetBaseline: true
    };
  }
  const resetReasons = [];
  const before = previous.counters;
  const after = current.counters;
  if (before.uptimeSec !== null && after.uptimeSec !== null && after.uptimeSec < before.uptimeSec) {
    resetReasons.push(RATE_REASONS.uptimeDecreased);
  }
  if (before.statsReset !== null && after.statsReset !== null && before.statsReset !== after.statsReset) {
    resetReasons.push(RATE_REASONS.statsResetChanged);
  }
  const regressedCounters = [];
  for (const field of RESET_COUNTER_FIELDS) {
    const oldValue = before[field];
    const newValue = after[field];
    if (oldValue !== null && newValue !== null && newValue < oldValue) {
      regressedCounters.push(field);
    }
  }
  if (regressedCounters.length > 0) {
    resetReasons.push(RATE_REASONS.counterRegressed);
  }
  const queryCallsRegressed = before.queryCalls !== null && after.queryCalls !== null && after.queryCalls < before.queryCalls;
  if (queryCallsRegressed) {
    regressedCounters.push("queryCalls");
  }
  if (resetReasons.length > 0) {
    return {
      status: "reset",
      metrics,
      reasons: queryCallsRegressed ? [...resetReasons, RATE_REASONS.queryCallsRegressed] : resetReasons,
      regressedCounters,
      intervalSec,
      resetBaseline: true
    };
  }
  const reasons = queryCallsRegressed ? [RATE_REASONS.queryCallsRegressed] : [];
  const commitsDelta = delta(before, after, "commits");
  const rollbacksDelta = delta(before, after, "rollbacks");
  const queryCallsDelta = queryCallsRegressed ? null : delta(before, after, "queryCalls");
  const cacheHitsDelta = delta(before, after, "cacheHits");
  const cacheMissesDelta = delta(before, after, "cacheMisses");
  const tmpTablesDelta = delta(before, after, "tmpTables");
  const tmpDiskTablesDelta = delta(before, after, "tmpDiskTables");
  const deadlocksDelta = delta(before, after, "deadlocks");
  let tps = null;
  if (commitsDelta !== null && rollbacksDelta !== null) {
    tps = (commitsDelta + rollbacksDelta) / intervalSec;
  }
  let qps = null;
  if (queryCallsDelta !== null) {
    qps = queryCallsDelta / intervalSec;
  }
  let rollbackRatio = null;
  if (commitsDelta !== null && rollbacksDelta !== null) {
    const total = commitsDelta + rollbacksDelta;
    if (total > 0) {
      rollbackRatio = rollbacksDelta / total;
    }
  }
  let cacheHitRatio = null;
  if (cacheHitsDelta !== null && cacheMissesDelta !== null) {
    const total = cacheHitsDelta + cacheMissesDelta;
    if (total > 0) {
      cacheHitRatio = Math.min(1, Math.max(0, cacheHitsDelta / total));
    }
  }
  let tempDiskRatio = null;
  if (tmpTablesDelta !== null && tmpDiskTablesDelta !== null) {
    if (tmpTablesDelta > 0) {
      tempDiskRatio = tmpDiskTablesDelta / tmpTablesDelta;
    }
  }
  return {
    status: "ok",
    metrics: {
      tps,
      qps,
      rollback_ratio: rollbackRatio,
      cache_hit_ratio: cacheHitRatio,
      deadlocks_delta: deadlocksDelta,
      temp_disk_ratio: tempDiskRatio
    },
    reasons,
    regressedCounters,
    intervalSec,
    resetBaseline: false
  };
}

// src/metrics/collection-plan.ts
var QUERY_CADENCE_MS = {
  core: 5 * 60 * 1e3,
  slowQueries: 15 * 60 * 1e3,
  capacity: 60 * 60 * 1e3,
  replicationProbe: 60 * 60 * 1e3,
  replicationActive: 5 * 60 * 1e3
};
var QUERY_TIMEOUT_SECS = {
  core: 5,
  slowQueries: 15,
  capacity: 15,
  locks: 5,
  replication: 10
};

// src/metrics/error-classification.ts
function classifyMetricsQueryError(message) {
  if (!message) {
    return null;
  }
  const text = message.toLowerCase();
  if (text.includes("pg_stat_statements")) {
    if (text.includes("shared_preload_libraries") || text.includes("must be loaded")) {
      return LIMITATION_CODES.pgStatStatementsNotPreloaded;
    }
    if (text.includes("does not exist") || text.includes("undefined table") || text.includes("no such table")) {
      return LIMITATION_CODES.pgStatStatementsMissing;
    }
  }
  const mentionsPerformanceSchema = text.includes("performance_schema") || text.includes("global_status") || text.includes("events_statements_summary");
  if (mentionsPerformanceSchema) {
    if (text.includes("denied") || text.includes("1142") || text.includes("permission")) {
      return LIMITATION_CODES.performanceSchemaUnavailable;
    }
    if (text.includes("disabled") || text.includes("unknown database")) {
      return LIMITATION_CODES.performanceSchemaDisabled;
    }
  }
  if (text.includes("process privilege") || text.includes("1227") && text.includes("process") || text.includes("access denied") && text.includes("process")) {
    return LIMITATION_CODES.processPrivilegeMissing;
  }
  const mentionsReplication = text.includes("replica") || text.includes("slave");
  if (mentionsReplication && (text.includes("denied") || text.includes("1227") || text.includes("replication client") || text.includes("replica monitor"))) {
    return LIMITATION_CODES.replicationStatusDenied;
  }
  if (text.includes("insufficient privilege")) {
    return LIMITATION_CODES.pgSessionDetailsRestricted;
  }
  return null;
}

// src/metrics-collector.ts
var HOUR_MS = 60 * 6e4;
var POSTGRES_TABLE_ROW_LIMIT = 1e3;
var QUERY_SHAPE_ERROR = /(permission denied|command denied|\b1142\b|\b1227\b|process privilege|unknown column|unknown table|doesn't exist|does not exist|no such table|no such column|performance_schema|events_statements_summary|global_status)/iu;
var TRANSPORT_ERROR = /(access denied for user|authentication failed|connection refused|connection reset|could not connect|failed to connect|no route to host|unknown database|dbx not running|keyring|secret key|data migration)/iu;
function messageOf2(error) {
  return error instanceof Error ? error.message : String(error);
}
function failureCodeOf(error) {
  const candidate = error;
  if (!candidate) return null;
  if (typeof candidate.code === "string") return candidate.code;
  if (typeof candidate.toFailure === "function") {
    try {
      const code = candidate.toFailure()?.code;
      if (typeof code === "string") return code;
    } catch {
      return null;
    }
  }
  return null;
}
function isDegradableQueryError(error, extra) {
  const code = failureCodeOf(error);
  if (code !== null && code !== "query_failed") return false;
  const message = messageOf2(error);
  if (TRANSPORT_ERROR.test(message)) return false;
  if (extra?.test(message)) return true;
  return QUERY_SHAPE_ERROR.test(message);
}
function isPgStatStatementsQueryError(error) {
  const code = failureCodeOf(error);
  if (code !== null && code !== "query_failed") return false;
  const message = messageOf2(error);
  if (TRANSPORT_ERROR.test(message)) return false;
  return /pg_stat_statements/iu.test(message);
}
function contractCodes(codes) {
  return [...new Set(codes)];
}
function shortServerVersion(engine, version, versionText) {
  if (version) {
    return engine === "postgres" ? `${version.major}.${version.minor}` : `${version.major}.${version.minor}.${version.patch}`;
  }
  if (versionText) {
    const match = /(\d+)\.(\d+)(?:\.(\d+))?/u.exec(versionText);
    if (match) {
      return engine === "postgres" ? `${match[1]}.${match[2]}` : `${match[1]}.${match[2]}.${match[3] ?? "0"}`;
    }
  }
  return null;
}
function counterDelta(previous, current, a, b) {
  if (!previous) return null;
  if (b === void 0) {
    const before2 = previous[a];
    const after2 = current[a];
    if (typeof before2 !== "number" || typeof after2 !== "number") return null;
    return after2 >= before2 ? after2 - before2 : null;
  }
  const beforeA = previous[a];
  const beforeB = previous[b];
  const afterA = current[a];
  const afterB = current[b];
  if (typeof beforeA !== "number" || typeof beforeB !== "number" || typeof afterA !== "number" || typeof afterB !== "number") {
    return null;
  }
  const before = beforeA + beforeB;
  const after = afterA + afterB;
  return after >= before ? after - before : null;
}
var MetricsCollector = class {
  constructor(query) {
    this.query = query;
  }
  states = /* @__PURE__ */ new Map();
  async collectCore(connection, context) {
    const previousState = context.previousState ?? this.states.get(connection.id) ?? null;
    if (connection.engine === "postgres") {
      return this.collectPostgresCore(connection, context, previousState);
    }
    return this.collectMySqlCore(connection, context, previousState);
  }
  async collectSlowQueries(connection, context) {
    const state = this.states.get(connection.id) ?? {};
    try {
      if (connection.engine === "postgres") {
        if (!state.pgStatStatementsSchema || state.pgStatStatementsUsable !== true) {
          return {
            ok: true,
            entries: [],
            limitations: [
              state.pgStatStatementsSchema ? "pg_stat_statements_not_preloaded" : "pg_stat_statements_missing"
            ]
          };
        }
        const result2 = await this.query(
          connection.id,
          buildPostgresSlowQueriesQuery({ schema: state.pgStatStatementsSchema, version: state.version ?? null }),
          { timeoutSecs: QUERY_TIMEOUT_SECS.slowQueries, maxRows: 100 }
        );
        const parsed2 = parsePostgresSlowQueries(result2);
        return {
          ok: true,
          entries: parsed2.entries.map((entry) => this.slowQueryEntry(connection.id, context.now, entry)),
          limitations: contractCodes(parsed2.limitations),
          truncated: parsed2.truncated
        };
      }
      const engine = state.engine ?? connection.engine;
      if (state.slowQueriesUsable === false) {
        return { ok: true, entries: [], limitations: ["slow_queries_unavailable"] };
      }
      const result = await this.query(connection.id, buildMySqlSlowQueriesQuery(engine), {
        timeoutSecs: QUERY_TIMEOUT_SECS.slowQueries,
        maxRows: 100
      });
      const parsed = parseMySqlSlowQueries(result, engine);
      return {
        ok: true,
        entries: parsed.entries.map((entry) => this.slowQueryEntry(connection.id, context.now, entry)),
        limitations: contractCodes(parsed.limitations),
        truncated: parsed.truncated
      };
    } catch (error) {
      return {
        ok: false,
        entries: [],
        limitations: [this.optionalLimitation(error, "slow_queries_unavailable")]
      };
    }
  }
  async collectDatabaseCapacity(connection, context) {
    const state = this.states.get(connection.id) ?? {};
    try {
      if (connection.engine === "postgres") {
        const databaseResult = await this.query(
          connection.id,
          buildPostgresDatabaseCapacityQuery(),
          { timeoutSecs: QUERY_TIMEOUT_SECS.capacity, maxRows: 1e3 }
        );
        const databases = parsePostgresDatabaseCapacity(databaseResult);
        const limitations = [...databases.limitations];
        const chosen = choosePostgresTableDatabase({
          configuredDatabase: connection.database,
          databases: databases.databases.map((entry) => ({
            name: entry.name,
            sizeBytes: entry.sizeBytes,
            isTemplate: false
          }))
        });
        let tables;
        if (chosen) {
          try {
            const tableResult = await this.query(
              connection.id,
              buildPostgresTableCapacityQuery(),
              { database: chosen, timeoutSecs: QUERY_TIMEOUT_SECS.capacity, maxRows: 1e3 }
            );
            const parsedTables = parsePostgresTableCapacity(tableResult);
            limitations.push(...parsedTables.limitations);
            tables = parsedTables.tables.map((entry) => this.tableEntry(connection.id, context.now, entry, chosen));
          } catch (error) {
            limitations.push(this.optionalLimitation(error, "unknown"));
          }
        }
        return {
          ok: true,
          databases: databases.databases.map((entry) => ({
            connectionId: connection.id,
            database: entry.name,
            sizeBytes: entry.sizeBytes,
            capturedAt: context.now
          })),
          totalSizeBytes: databases.totalSizeBytes,
          ...tables !== void 0 ? { tables } : {},
          tablesDatabase: chosen,
          limitations: contractCodes(limitations),
          truncated: databases.truncated
        };
      }
      const result = await this.query(connection.id, buildMySqlCapacityQuery(), {
        timeoutSecs: QUERY_TIMEOUT_SECS.capacity,
        maxRows: 1e3
      });
      const parsed = parseMySqlCapacity(result);
      return {
        ok: true,
        databases: parsed.databases.map((entry) => ({
          connectionId: connection.id,
          database: entry.name,
          sizeBytes: entry.sizeBytes,
          capturedAt: context.now
        })),
        totalSizeBytes: parsed.totalSizeBytes,
        tables: parsed.tables.map((entry) => this.tableEntry(connection.id, context.now, entry, entry.database)),
        tablesDatabase: null,
        limitations: contractCodes(parsed.limitations),
        truncated: parsed.truncated
      };
    } catch (error) {
      return {
        ok: false,
        databases: [],
        totalSizeBytes: null,
        limitations: [this.optionalLimitation(error, "unknown")]
      };
    }
  }
  async collectTableCapacity(connection, database, context) {
    try {
      if (connection.engine !== "postgres") {
        return { ok: false, tables: [], limitations: ["unsupported_engine"] };
      }
      const result = await this.query(connection.id, buildPostgresTableCapacityQuery(), {
        database,
        timeoutSecs: QUERY_TIMEOUT_SECS.capacity,
        maxRows: POSTGRES_TABLE_ROW_LIMIT
      });
      const parsed = parsePostgresTableCapacity(result);
      return {
        ok: true,
        tables: parsed.tables.map((entry) => this.tableEntry(connection.id, context.now, entry, database)),
        limitations: contractCodes(parsed.limitations),
        truncated: parsed.truncated
      };
    } catch (error) {
      return { ok: false, tables: [], limitations: [this.optionalLimitation(error, "unknown")] };
    }
  }
  async collectBlocking(connection, context) {
    const state = this.states.get(connection.id) ?? {};
    try {
      if (connection.engine === "postgres") {
        const result2 = await this.query(
          connection.id,
          buildPostgresLockChainQuery({ lockWaitStart: supportsPgLockWaitStart(state.version ?? null) }),
          {
            timeoutSecs: QUERY_TIMEOUT_SECS.locks,
            maxRows: 100
          }
        );
        const parsed2 = parsePostgresLockChains(result2);
        return {
          ok: true,
          entries: parsed2.entries.map((entry) => ({
            connectionId: connection.id,
            waitingSessionId: entry.waitingPid === null ? null : String(entry.waitingPid),
            blockingSessionIds: entry.blockingPids.map(String),
            waitSec: entry.waitSec,
            blockingTxSec: entry.blockingTxSec,
            database: entry.waitingDatabase,
            table: entry.waitingTable,
            capturedAt: context.now
          })),
          limitations: contractCodes(parsed2.limitations),
          truncated: parsed2.truncated
        };
      }
      const engine = state.engine ?? connection.engine;
      const result = await this.query(connection.id, buildMySqlLockChainQuery(engine, state.version ?? null), {
        timeoutSecs: QUERY_TIMEOUT_SECS.locks,
        maxRows: 100
      });
      const parsed = parseMySqlLockChains(result);
      return {
        ok: true,
        entries: parsed.entries.map((entry) => ({
          connectionId: connection.id,
          waitingSessionId: entry.waitingThread === null ? null : String(entry.waitingThread),
          blockingSessionIds: entry.blockingThread === null ? [] : [String(entry.blockingThread)],
          waitSec: entry.waitSec,
          blockingTxSec: entry.blockingTxSec,
          database: entry.waitingSchema,
          table: entry.waitingTable,
          capturedAt: context.now
        })),
        limitations: contractCodes(parsed.limitations),
        truncated: parsed.truncated
      };
    } catch (error) {
      return {
        ok: false,
        entries: [],
        limitations: [this.optionalLimitation(error, connection.engine === "postgres" ? "unknown" : "session_tx_details_unavailable")]
      };
    }
  }
  async collectReplication(connection, context) {
    const state = this.states.get(connection.id) ?? {};
    try {
      if (connection.engine === "postgres") {
        const isStandby = state.pgIsStandby === true;
        const result2 = await this.query(connection.id, buildPostgresReplicationQuery(isStandby), {
          timeoutSecs: QUERY_TIMEOUT_SECS.replication,
          maxRows: 100
        });
        const parsed2 = parsePostgresReplication(result2, isStandby);
        return {
          ok: true,
          state: parsed2.state,
          lagSec: parsed2.lagSec,
          limitations: contractCodes(parsed2.limitations),
          truncated: parsed2.truncated
        };
      }
      const engine = state.engine ?? connection.engine;
      const result = await this.query(connection.id, buildMySqlReplicationQuery(engine, state.version ?? null), {
        timeoutSecs: QUERY_TIMEOUT_SECS.replication,
        maxRows: 100
      });
      const parsed = parseMySqlReplication(result);
      return {
        ok: true,
        state: parsed.state,
        lagSec: parsed.lagSec,
        limitations: contractCodes(parsed.limitations),
        truncated: parsed.truncated
      };
    } catch (error) {
      return {
        ok: false,
        state: "unknown",
        lagSec: null,
        limitations: [this.optionalLimitation(error, "replication_status_denied")]
      };
    }
  }
  async collectPostgresCore(connection, context, previousState) {
    const previousSchema = previousState?.pgStatStatementsUsable === true ? previousState.pgStatStatementsSchema ?? null : null;
    const lockWaitStart = supportsPgLockWaitStart(previousState?.version ?? null);
    let result;
    try {
      result = await this.query(
        connection.id,
        buildPostgresCoreQuery({
          ...previousSchema ? { pgStatStatementsSchema: previousSchema } : {},
          lockWaitStart
        }),
        { timeoutSecs: QUERY_TIMEOUT_SECS.core, maxRows: 10 }
      );
    } catch (error) {
      if (!previousSchema || !isPgStatStatementsQueryError(error)) throw error;
      result = await this.query(connection.id, buildPostgresCoreQuery({ lockWaitStart }), {
        timeoutSecs: QUERY_TIMEOUT_SECS.core,
        maxRows: 10
      });
    }
    const parsed = parsePostgresCore(result);
    const version = parsed.capabilities.version;
    const serverVersion = shortServerVersion("postgres", version, parsed.capabilities.versionText);
    const state = {
      engine: "postgres",
      version,
      serverVersion,
      pgStatStatementsSchema: parsed.capabilities.pgStatStatements?.schema ?? null,
      pgStatStatementsPreloaded: parsed.capabilities.pgStatStatements?.preloaded ?? null,
      pgStatStatementsUsable: parsed.capabilities.pgStatStatements?.usable === true,
      pgIsStandby: parsed.capabilities.isStandby,
      slowQueriesUsable: parsed.capabilities.slowQueriesUsable
    };
    this.states.set(connection.id, state);
    return this.coreResult(connection, context, parsed, state, serverVersion);
  }
  async collectMySqlCore(connection, context, previousState) {
    let state = {
      ...previousState,
      engine: previousState?.engine ?? connection.engine,
      version: previousState?.version ?? null
    };
    const degraded = state.mysqlDegraded === true;
    const retryAt = state.mysqlPrimaryRetryAt ?? null;
    let parsed;
    const runDegraded = async (primaryError) => {
      const show = parseMySqlShowStatus(
        await this.query(connection.id, buildMySqlShowStatusQuery(), {
          timeoutSecs: QUERY_TIMEOUT_SECS.core,
          maxRows: 1e3
        })
      );
      const session = parseMySqlSessionSnapshot(
        await this.query(connection.id, buildMySqlSessionSnapshotQuery(), {
          timeoutSecs: QUERY_TIMEOUT_SECS.core,
          maxRows: 10
        }),
        state.engine ?? connection.engine
      );
      const combined = combineMySqlDegradedCore(show, session);
      if (primaryError) {
        const code = classifyMetricsQueryError(messageOf2(primaryError));
        combined.limitations.push(code ?? "unknown");
      }
      return combined;
    };
    if (!degraded || retryAt === null || context.now >= retryAt) {
      try {
        const result = await this.query(
          connection.id,
          buildMySqlCoreQuery(state.engine ?? connection.engine, state.version ?? null),
          { timeoutSecs: QUERY_TIMEOUT_SECS.core, maxRows: 10 }
        );
        parsed = parseMySqlCore(result, state.engine ?? connection.engine);
        if (needsMySqlShowFallback(parsed)) {
          parsed = await runDegraded(null);
          state = { ...state, mysqlDegraded: true, mysqlPrimaryRetryAt: context.now + HOUR_MS };
        } else {
          state = { ...state, mysqlDegraded: false, mysqlPrimaryRetryAt: null };
        }
      } catch (error) {
        if (!isDegradableQueryError(error)) throw error;
        parsed = await runDegraded(error);
        state = { ...state, mysqlDegraded: true, mysqlPrimaryRetryAt: context.now + HOUR_MS };
      }
    } else {
      parsed = await runDegraded(null);
      state = { ...state, mysqlDegraded: true, mysqlPrimaryRetryAt: retryAt };
    }
    const engine = parsed.capabilities.engine;
    const version = parsed.capabilities.version;
    state = {
      ...state,
      engine,
      version,
      serverVersion: shortServerVersion(engine, version, parsed.capabilities.versionText),
      slowQueriesUsable: parsed.capabilities.slowQueriesUsable
    };
    const limitations = [...parsed.limitations, "tps_explicit_transactions_only"];
    this.states.set(connection.id, state);
    return this.coreResult(connection, context, { ...parsed, limitations }, state, state.serverVersion ?? null);
  }
  coreResult(connection, context, parsed, state, serverVersion) {
    const previousCounters = context.previousCounters;
    const previousAt = context.previousAt;
    const rates = computeRates(
      previousCounters && previousAt !== null ? { at: previousAt, counters: previousCounters } : null,
      { at: context.now, counters: parsed.counters }
    );
    const metrics = {
      ...emptyMetricValues(),
      ...parsed.metrics,
      ...rates.metrics
    };
    const cacheAccessesDelta = rates.status === "ok" ? counterDelta(previousCounters, parsed.counters, "cacheHits", "cacheMisses") : null;
    const tempTablesDelta = rates.status === "ok" ? counterDelta(previousCounters, parsed.counters, "tmpTables") : null;
    return {
      serverVersion,
      metrics,
      counters: { ...parsed.counters },
      limitations: contractCodes(parsed.limitations),
      state,
      longestLockWaitSec: parsed.longestLockWaitSec,
      longestIdleInTxSec: parsed.longestIdleInTxSec,
      cacheAccessesDelta,
      tempTablesDelta,
      truncated: parsed.truncated
    };
  }
  slowQueryEntry(connectionId, now, entry) {
    return {
      connectionId,
      database: entry.databaseName,
      queryId: entry.digest ?? entry.queryId,
      template: entry.template,
      calls: entry.calls,
      totalMs: entry.totalTimeMs,
      meanMs: entry.meanTimeMs,
      maxMs: entry.maxTimeMs,
      rowsExamined: entry.rowsExamined,
      rowsSent: entry.rowsSent,
      noIndexUsed: entry.noIndexUsed,
      tempDiskTables: entry.tempDiskTables,
      deltaCalls: null,
      deltaTotalMs: null,
      capturedAt: now
    };
  }
  tableEntry(connectionId, now, entry, database) {
    return {
      connectionId,
      database: entry.database ?? database,
      schema: entry.schema,
      table: entry.table,
      totalBytes: entry.totalBytes,
      tableBytes: entry.dataBytes,
      indexBytes: entry.indexBytes,
      freeBytes: entry.freeBytes,
      estimatedRows: entry.estimatedRows,
      deadTuples: entry.deadRows,
      deadTupleRatio: entry.deadRatio,
      capturedAt: now
    };
  }
  optionalLimitation(error, fallback) {
    const classified = classifyMetricsQueryError(messageOf2(error));
    if (classified) return classified;
    return fallback;
  }
};
function createMetricsCollector(query) {
  return new MetricsCollector(query);
}

// src/observatory-service.ts
var import_node_fs4 = require("node:fs");
var import_node_path4 = require("node:path");

// src/alerts.ts
function createEmptyAlertState() {
  return { alerts: {}, rules: {}, lastUptimeByConnection: {} };
}
var FIVE_MINUTES_MS = 5 * 6e4;
var FIFTEEN_MINUTES_MS = 15 * 6e4;
var ONE_HOUR_MS = 60 * 6e4;
function requiredCount(baseCount, intervalSec) {
  return requiredCountForDuration(baseCount * FIVE_MINUTES_MS, intervalSec);
}
function requiredCountForDuration(durationMs, intervalSec) {
  return Math.max(1, Math.ceil(durationMs / (Math.max(1, intervalSec) * 1e3)));
}
function alertKey(connectionId, rule) {
  return `${connectionId}:${rule}`;
}
function emptyRuleState() {
  return { warningCount: 0, criticalCount: 0, recoveryCount: 0, recentDeadlocks: [] };
}
function ruleState(state, key) {
  state.rules[key] ??= emptyRuleState();
  return state.rules[key];
}
function cloneState(state) {
  return JSON.parse(JSON.stringify(state));
}
function setAlert(state, connectionId, rule, options) {
  const key = alertKey(connectionId, rule);
  const existing = state.alerts[key];
  if (!options.active) {
    if (existing && existing.state === "firing") {
      existing.state = "resolved";
      existing.updatedAt = options.now;
      existing.resolvedAt = options.now;
    }
    return;
  }
  const severity = options.severity ?? "warning";
  if (existing) {
    if (existing.state === "firing") {
      existing.severity = severity;
      existing.metric = options.metric;
      existing.value = options.value;
      existing.threshold = options.threshold;
      existing.updatedAt = options.now;
      existing.resolvedAt = null;
    } else {
      existing.state = "firing";
      existing.severity = severity;
      existing.metric = options.metric;
      existing.value = options.value;
      existing.threshold = options.threshold;
      existing.triggeredAt = options.now;
      existing.updatedAt = options.now;
      existing.resolvedAt = null;
    }
    return;
  }
  state.alerts[key] = {
    id: key,
    connectionId,
    rule,
    severity,
    state: "firing",
    metric: options.metric,
    value: options.value,
    threshold: options.threshold,
    triggeredAt: options.now,
    updatedAt: options.now,
    resolvedAt: null
  };
}
function stepRule(state, params) {
  const key = alertKey(params.connectionId, params.rule);
  const rs = ruleState(state, key);
  if (params.criticalNow) {
    rs.criticalCount += 1;
    rs.warningCount = 0;
    rs.recoveryCount = 0;
    if (rs.criticalCount >= params.criticalRequired) {
      setAlert(state, params.connectionId, params.rule, {
        active: true,
        severity: "critical",
        metric: params.metric,
        value: params.value,
        threshold: params.threshold,
        now: params.now
      });
    }
    return;
  }
  if (params.warningNow) {
    rs.warningCount += 1;
    rs.criticalCount = 0;
    rs.recoveryCount = 0;
    if (rs.warningCount >= params.warningRequired) {
      const existing = state.alerts[key];
      const severity = existing?.state === "firing" && existing.severity === "critical" ? "critical" : "warning";
      setAlert(state, params.connectionId, params.rule, {
        active: true,
        severity,
        metric: params.metric,
        value: params.value,
        threshold: params.threshold,
        now: params.now
      });
    }
    return;
  }
  if (params.recoveryNow) {
    rs.recoveryCount += 1;
    rs.warningCount = 0;
    rs.criticalCount = 0;
    if (rs.recoveryCount >= params.recoveryRequired) {
      setAlert(state, params.connectionId, params.rule, {
        active: false,
        metric: params.metric,
        value: params.value,
        threshold: params.threshold,
        now: params.now
      });
    }
    return;
  }
  rs.warningCount = 0;
  rs.criticalCount = 0;
  rs.recoveryCount = 0;
}
function looksLikeAuthFailure(message) {
  return /\b(auth|authentication|password|access denied|permission|login)\b/iu.test(message);
}
function handleFailure(state, input) {
  const failure2 = input.failure;
  if (!failure2) return;
  if (failure2.code !== "connection_failed") return;
  const key = alertKey(input.connectionId, "unavailable");
  const rs = ruleState(state, key);
  const threshold = requiredCount(looksLikeAuthFailure(failure2.message) ? 2 : 3, input.intervalSec);
  rs.criticalCount += 1;
  rs.warningCount = 0;
  rs.recoveryCount = 0;
  if (rs.criticalCount >= threshold) {
    setAlert(state, input.connectionId, "unavailable", {
      active: true,
      severity: "critical",
      metric: null,
      value: null,
      threshold: null,
      now: input.now
    });
  }
}
function handleSuccess(state, input) {
  const metrics = input.metrics;
  const connectionId = input.connectionId;
  const intervalSec = input.intervalSec;
  const now = input.now;
  const unavailableKey = alertKey(connectionId, "unavailable");
  const unavailable = state.alerts[unavailableKey];
  if (unavailable && unavailable.state === "firing") {
    setAlert(state, connectionId, "unavailable", {
      active: false,
      metric: null,
      value: null,
      threshold: null,
      now
    });
  }
  const unavailableRule = state.rules[unavailableKey];
  if (unavailableRule) {
    unavailableRule.warningCount = 0;
    unavailableRule.criticalCount = 0;
    unavailableRule.recoveryCount = 0;
  }
  const previousUptime = state.lastUptimeByConnection[connectionId] ?? null;
  const currentUptime = metrics.uptime_sec;
  if (previousUptime !== null && currentUptime !== null && currentUptime < previousUptime) {
    for (const key of Object.keys(state.rules)) {
      if (key.startsWith(`${connectionId}:`)) {
        state.rules[key] = emptyRuleState();
      }
    }
    state.lastUptimeByConnection[connectionId] = currentUptime;
    return;
  }
  state.lastUptimeByConnection[connectionId] = currentUptime ?? previousUptime;
  const baseParams = {
    connectionId,
    now,
    criticalRequired: requiredCount(2, intervalSec),
    warningRequired: requiredCount(2, intervalSec),
    recoveryRequired: requiredCount(2, intervalSec)
  };
  const response = metrics.response_ms;
  if (response !== null && Number.isFinite(response)) {
    const median = input.medianResponseMs24h ?? 0;
    const baseline = Math.max(3e3, 3 * median);
    const criticalNow = response > 1e4;
    const warningNow = !criticalNow && response > baseline;
    const recoveryNow = response < Math.max(1500, 1.5 * median);
    stepRule(state, {
      ...baseParams,
      rule: "slow_response",
      criticalNow,
      warningNow,
      recoveryNow,
      warningRequired: requiredCount(3, intervalSec),
      metric: "response_ms",
      value: response,
      threshold: criticalNow ? 1e4 : baseline
    });
  }
  const used = metrics.connections_used;
  const max = metrics.connections_max;
  if (used !== null && max !== null && max > 0) {
    const ratio = used / max;
    const remaining = max - used;
    const immediate = ratio >= 0.95 || remaining <= 2;
    const criticalNow = ratio >= 0.9 || immediate;
    const warningNow = !criticalNow && ratio >= 0.8;
    const recoveryNow = ratio < 0.75;
    stepRule(state, {
      ...baseParams,
      rule: "connections_high",
      criticalNow,
      warningNow,
      recoveryNow,
      criticalRequired: immediate ? requiredCount(1, intervalSec) : baseParams.criticalRequired,
      metric: "connections_used",
      value: used,
      threshold: criticalNow ? max * 0.9 : max * 0.8
    });
  }
  const idleCount = metrics.sessions_idle_in_tx;
  const longestIdleInTx = input.longestIdleInTxSec ?? null;
  if (idleCount !== null && (idleCount === 0 || longestIdleInTx !== null)) {
    const idleSeconds = longestIdleInTx ?? 0;
    const criticalNow = idleCount > 0 && (idleSeconds >= 1800 || idleCount >= 5 && idleSeconds >= 60);
    const warningNow = !criticalNow && idleCount > 0 && idleSeconds >= 300;
    const recoveryNow = idleCount === 0 || idleSeconds < 60;
    stepRule(state, {
      ...baseParams,
      rule: "idle_in_transaction",
      criticalNow,
      warningNow,
      recoveryNow,
      metric: "longest_tx_sec",
      value: longestIdleInTx,
      threshold: criticalNow ? 1800 : 300
    });
  }
  const longestTx = metrics.longest_tx_sec;
  const longestQuery = metrics.longest_query_sec;
  if (longestTx !== null || longestQuery !== null) {
    const value = Math.max(longestTx ?? Number.NEGATIVE_INFINITY, longestQuery ?? Number.NEGATIVE_INFINITY);
    const criticalNow = value >= 1800;
    const warningNow = !criticalNow && value >= 300;
    const recoveryNow = value < 60;
    stepRule(state, {
      ...baseParams,
      rule: "long_transaction",
      criticalNow,
      warningNow,
      recoveryNow,
      metric: "longest_tx_sec",
      value,
      threshold: criticalNow ? 1800 : 300
    });
  }
  const waiters = metrics.lock_waiters;
  if (waiters !== null) {
    const waitSec = input.longestLockWaitSec ?? null;
    const criticalNow = waiters >= 10 || waiters > 0 && waitSec !== null && waitSec >= 120;
    const warningNow = !criticalNow && (waiters >= 5 || waiters > 0 && waitSec !== null && waitSec >= 30);
    const recoveryNow = waiters === 0 || waiters > 0 && waitSec !== null && waitSec < 5;
    stepRule(state, {
      ...baseParams,
      rule: "lock_waiting",
      criticalNow,
      warningNow,
      recoveryNow,
      metric: "lock_waiters",
      value: waiters,
      threshold: criticalNow ? 10 : 5
    });
  }
  const deadlocksDelta = metrics.deadlocks_delta;
  if (deadlocksDelta !== null && Number.isFinite(deadlocksDelta)) {
    const key = alertKey(connectionId, "deadlocks");
    const rs = ruleState(state, key);
    rs.recentDeadlocks = (rs.recentDeadlocks ?? []).filter((entry) => entry.at >= now - FIFTEEN_MINUTES_MS);
    if (deadlocksDelta > 0) rs.recentDeadlocks.push({ at: now, value: deadlocksDelta });
    const sum = rs.recentDeadlocks.reduce((total, entry) => total + entry.value, 0);
    const criticalNow = sum >= 10;
    const warningNow = !criticalNow && sum >= 3;
    const recoveryNow = deadlocksDelta === 0 && sum === 0;
    stepRule(state, {
      ...baseParams,
      rule: "deadlocks",
      criticalNow,
      warningNow,
      recoveryNow,
      criticalRequired: 1,
      warningRequired: 1,
      recoveryRequired: requiredCountForDuration(FIFTEEN_MINUTES_MS, intervalSec),
      metric: "deadlocks_delta",
      value: deadlocksDelta,
      threshold: criticalNow ? 10 : 3
    });
  }
  const hitRatio = metrics.cache_hit_ratio;
  const cacheAccesses = input.cacheAccessesDelta ?? null;
  if (hitRatio !== null && Number.isFinite(hitRatio) && cacheAccesses !== null && cacheAccesses >= 1e3) {
    const criticalNow = hitRatio < 0.9;
    const warningNow = !criticalNow && hitRatio < 0.95;
    const recoveryNow = hitRatio >= 0.96;
    stepRule(state, {
      ...baseParams,
      rule: "cache_hit_low",
      criticalNow,
      warningNow,
      recoveryNow,
      warningRequired: requiredCount(3, intervalSec),
      criticalRequired: requiredCount(3, intervalSec),
      metric: "cache_hit_ratio",
      value: hitRatio,
      threshold: criticalNow ? 0.9 : 0.95
    });
  }
  const tempRatio = metrics.temp_disk_ratio;
  const tempTables = input.tempTablesDelta ?? null;
  if (tempRatio !== null && Number.isFinite(tempRatio) && tempTables !== null && tempTables >= 100) {
    const warningNow = tempRatio > 0.25;
    const recoveryNow = tempRatio < 0.1;
    stepRule(state, {
      ...baseParams,
      rule: "temp_disk_high",
      criticalNow: false,
      warningNow,
      recoveryNow,
      warningRequired: requiredCount(3, intervalSec),
      metric: "temp_disk_ratio",
      value: tempRatio,
      threshold: 0.25
    });
  }
  if (input.tables && input.tables.length > 0) {
    const rows = input.tables.filter(
      (table) => table.deadTuples !== null && table.deadTupleRatio !== null
    );
    if (rows.length > 0) {
      const worst = rows.reduce(
        (current, table) => (table.deadTuples ?? -1) > (current.deadTuples ?? -1) ? table : current
      );
      const deadTuples = worst.deadTuples;
      const deadRatio = worst.deadTupleRatio;
      const criticalNow = deadTuples >= 1e5 && deadRatio >= 0.4;
      const warningNow = !criticalNow && deadTuples >= 1e4 && deadRatio >= 0.2;
      const recoveryNow = deadRatio < 0.1 || deadTuples < 5e3;
      stepRule(state, {
        ...baseParams,
        rule: "dead_tuples_high",
        criticalNow,
        warningNow,
        recoveryNow,
        warningRequired: requiredCountForDuration(3 * ONE_HOUR_MS, intervalSec),
        criticalRequired: requiredCountForDuration(2 * ONE_HOUR_MS, intervalSec),
        recoveryRequired: requiredCountForDuration(2 * ONE_HOUR_MS, intervalSec),
        metric: null,
        value: deadTuples,
        threshold: criticalNow ? 1e5 : 1e4
      });
    }
  }
  const replication = input.replication;
  if (replication && replication.state !== "unknown") {
    const replicationInterval = input.replicationIntervalSec ?? intervalSec;
    const replicationParams = {
      ...baseParams,
      criticalRequired: requiredCount(2, replicationInterval),
      warningRequired: requiredCount(2, replicationInterval),
      recoveryRequired: requiredCount(2, replicationInterval),
      rule: "replication_lag",
      metric: "replication_lag_sec"
    };
    if (replication.state === "not_configured") {
      stepRule(state, {
        ...replicationParams,
        criticalNow: false,
        warningNow: false,
        recoveryNow: true,
        value: null,
        threshold: 30
      });
    } else if (replication.state === "stopped") {
      stepRule(state, {
        ...replicationParams,
        criticalNow: true,
        warningNow: false,
        recoveryNow: false,
        value: replication.lagSec,
        threshold: 300
      });
    } else if (replication.lagSec !== null && Number.isFinite(replication.lagSec)) {
      const lag = replication.lagSec;
      const criticalNow = lag > 300;
      const warningNow = !criticalNow && lag > 30;
      const recoveryNow = lag < 10;
      stepRule(state, {
        ...replicationParams,
        criticalNow,
        warningNow,
        recoveryNow,
        value: lag,
        threshold: criticalNow ? 300 : 30
      });
    }
  }
}
function evaluateAlerts(state, input) {
  const next = cloneState(state);
  const connectionId = input.connectionId;
  if (input.environment !== "production") {
    for (const alert of Object.values(next.alerts)) {
      if (alert.connectionId === connectionId && alert.state === "firing") {
        alert.state = "resolved";
        alert.updatedAt = input.now;
        alert.resolvedAt = input.now;
      }
    }
    for (const key of Object.keys(next.rules)) {
      if (key.startsWith(`${connectionId}:`)) delete next.rules[key];
    }
    return next;
  }
  if (input.metrics === null) {
    handleFailure(next, input);
    return next;
  }
  handleSuccess(next, input);
  return next;
}

// src/collector.ts
function emptyCollectorCounters() {
  return {
    uptimeSec: null,
    commits: null,
    rollbacks: null,
    queryCalls: null,
    cacheHits: null,
    cacheMisses: null,
    tmpTables: null,
    tmpDiskTables: null,
    tempFiles: null,
    tempBytes: null,
    deadlocks: null,
    statsReset: null
  };
}
function normalizeCoreMetrics(metrics) {
  return { ...emptyMetricValues(), ...metrics };
}
function applySlowQueryDeltas(previous, current, now, connectionId) {
  const previousByKey = /* @__PURE__ */ new Map();
  for (const entry of previous ?? []) {
    previousByKey.set(slowQueryKey(entry), entry);
  }
  return current.map((entry) => {
    const key = slowQueryKey(entry);
    const before = previousByKey.get(key);
    let deltaCalls = null;
    let deltaTotalMs = null;
    if (before) {
      if (before.calls !== null && entry.calls !== null && entry.calls >= before.calls) {
        deltaCalls = entry.calls - before.calls;
      }
      if (before.totalMs !== null && entry.totalMs !== null && entry.totalMs >= before.totalMs) {
        deltaTotalMs = entry.totalMs - before.totalMs;
      }
    }
    return {
      ...entry,
      connectionId: entry.connectionId || connectionId,
      capturedAt: entry.capturedAt || now,
      deltaCalls,
      deltaTotalMs
    };
  });
}
function slowQueryKey(entry) {
  return entry.queryId ?? `${entry.database ?? ""}|${entry.template}`;
}

// src/estimated-calls.ts
var SECONDS_PER_DAY = 86400;
var SLOW_QUERY_INTERVAL_SEC = 15 * 60;
var CAPACITY_INTERVAL_SEC = 60 * 60;
var REPLICATION_PROBE_INTERVAL_SEC = 60 * 60;
var REPLICATION_ACTIVE_INTERVAL_SEC = 15 * 60;
function auxiliaryCallsPerDay(roundsPerDay, intervalSec, cadenceSec) {
  if (roundsPerDay <= 0) return 0;
  const roundsPerAuxiliary = Math.max(1, Math.ceil(cadenceSec / Math.max(1, intervalSec)));
  return 1 + Math.floor((roundsPerDay - 1) / roundsPerAuxiliary);
}
function estimateDailyCalls(settings, context = {}) {
  const intervalSec = Math.max(1, settings.sampleIntervalSec);
  const roundsPerDay = Math.max(1, Math.ceil(SECONDS_PER_DAY / intervalSec));
  const enabledIds = Object.entries(settings.connections).filter(([, value]) => value.enabled).map(([id]) => id);
  let total = 0;
  for (const id of enabledIds) {
    const connection = context.connections?.[id] ?? {};
    total += roundsPerDay;
    if (connection.slowQueriesAvailable !== false) {
      total += auxiliaryCallsPerDay(roundsPerDay, intervalSec, SLOW_QUERY_INTERVAL_SEC);
    }
    const capacityOccurrences = auxiliaryCallsPerDay(roundsPerDay, intervalSec, CAPACITY_INTERVAL_SEC);
    total += capacityOccurrences * (connection.engine === "postgres" ? 2 : 1);
    const replicationCadence = connection.replicationConfigured ? REPLICATION_ACTIVE_INTERVAL_SEC : REPLICATION_PROBE_INTERVAL_SEC;
    total += auxiliaryCallsPerDay(roundsPerDay, intervalSec, replicationCadence);
  }
  return total;
}

// src/history-store.ts
var import_node_crypto2 = require("node:crypto");
var import_node_fs2 = require("node:fs");
var import_node_path2 = require("node:path");
var DAY_MS = 864e5;
function safeFileKey(value) {
  return (0, import_node_crypto2.createHash)("sha256").update(value).digest("hex").slice(0, 32);
}
function dayKey(timestamp) {
  return new Date(timestamp).toISOString().slice(0, 10);
}
function dayKeyToMs(day) {
  const parsed = Date.parse(`${day}T00:00:00.000Z`);
  return Number.isFinite(parsed) ? parsed : null;
}
function isHistorySample(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value;
  if (typeof record.timestamp !== "number" || !Number.isFinite(record.timestamp)) return false;
  if (typeof record.intervalSec !== "number" || !Number.isFinite(record.intervalSec) || record.intervalSec <= 0) {
    return false;
  }
  if (record.scope !== void 0 && record.scope !== "core" && record.scope !== "capacity" && record.scope !== "replication") {
    return false;
  }
  return record.values !== null && typeof record.values === "object" && !Array.isArray(record.values);
}
var HistoryStore = class {
  constructor(dataDir2) {
    this.dataDir = dataDir2;
    this.historyRoot = (0, import_node_path2.join)(dataDir2, "history");
    this.latestRoot = (0, import_node_path2.join)(dataDir2, "latest");
  }
  historyRoot;
  latestRoot;
  appendSample(connectionId, sample) {
    const dir = (0, import_node_path2.join)(this.historyRoot, safeFileKey(connectionId));
    (0, import_node_fs2.mkdirSync)(dir, { recursive: true });
    const path = (0, import_node_path2.join)(dir, `${dayKey(sample.timestamp)}.jsonl`);
    (0, import_node_fs2.appendFileSync)(path, `${JSON.stringify(sample)}
`, "utf8");
  }
  /** Reads samples in [from, to). Malformed or half-written trailing lines are skipped. */
  readSamples(connectionId, from, to) {
    if (to <= from) return [];
    const dir = (0, import_node_path2.join)(this.historyRoot, safeFileKey(connectionId));
    if (!(0, import_node_fs2.existsSync)(dir)) return [];
    const samples = [];
    let cursor = Date.parse(`${dayKey(from)}T00:00:00.000Z`);
    while (cursor < to) {
      const path = (0, import_node_path2.join)(dir, `${dayKey(cursor)}.jsonl`);
      if ((0, import_node_fs2.existsSync)(path)) {
        const text = (0, import_node_fs2.readFileSync)(path, "utf8");
        for (const line of text.split("\n")) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const parsed = JSON.parse(trimmed);
            if (!isHistorySample(parsed)) continue;
            if (parsed.timestamp >= from && parsed.timestamp < to) samples.push(parsed);
          } catch {
          }
        }
      }
      cursor += DAY_MS;
    }
    samples.sort((left, right) => left.timestamp - right.timestamp);
    return samples;
  }
  cleanup(retentionDays, now) {
    if (!(0, import_node_fs2.existsSync)(this.historyRoot)) return [];
    const cutoff = now - Math.max(1, retentionDays) * DAY_MS;
    const removed = [];
    for (const entry of (0, import_node_fs2.readdirSync)(this.historyRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = (0, import_node_path2.join)(this.historyRoot, entry.name);
      let remaining = 0;
      for (const file of (0, import_node_fs2.readdirSync)(dir)) {
        if (!/^\d{4}-\d{2}-\d{2}\.jsonl$/u.test(file)) {
          remaining += 1;
          continue;
        }
        const day = file.slice(0, 10);
        const dayMs = dayKeyToMs(day);
        if (dayMs !== null && dayMs < dayCutoff(cutoff)) {
          (0, import_node_fs2.rmSync)((0, import_node_path2.join)(dir, file), { force: true });
          removed.push(file);
        } else {
          remaining += 1;
        }
      }
      if (remaining === 0) (0, import_node_fs2.rmSync)(dir, { recursive: true, force: true });
    }
    return removed;
  }
  writeLatest(key, value, savedAt) {
    (0, import_node_fs2.mkdirSync)(this.latestRoot, { recursive: true });
    const path = (0, import_node_path2.join)(this.latestRoot, `${safeFileKey(key)}.json`);
    const tempPath = `${path}.${process.pid}.${Date.now()}.tmp`;
    const snapshot = { savedAt, value };
    try {
      (0, import_node_fs2.writeFileSync)(tempPath, JSON.stringify(snapshot), "utf8");
      (0, import_node_fs2.renameSync)(tempPath, path);
    } catch (error) {
      try {
        (0, import_node_fs2.unlinkSync)(tempPath);
      } catch {
      }
      throw error;
    }
  }
  readLatest(key) {
    const path = (0, import_node_path2.join)(this.latestRoot, `${safeFileKey(key)}.json`);
    if (!(0, import_node_fs2.existsSync)(path)) return null;
    try {
      const parsed = JSON.parse((0, import_node_fs2.readFileSync)(path, "utf8"));
      if (typeof parsed.savedAt !== "number" || !Number.isFinite(parsed.savedAt)) return null;
      if (!("value" in parsed)) return null;
      return { savedAt: parsed.savedAt, value: parsed.value };
    } catch {
      return null;
    }
  }
};
function dayCutoff(cutoffMs) {
  return Date.parse(`${dayKey(cutoffMs)}T00:00:00.000Z`);
}

// src/limitations.ts
var MESSAGES = {
  pg_stat_statements_missing: "pg_stat_statements is not installed in this database; slow query summaries are unavailable.",
  pg_stat_statements_not_preloaded: "pg_stat_statements is not preloaded by the server; slow query summaries are unavailable.",
  pg_session_details_restricted: "The account cannot see all session details; some session metrics are limited.",
  performance_schema_disabled: "performance_schema is disabled; slow query summaries and lock chains are unavailable.",
  performance_schema_unavailable: "performance_schema cannot be read with this account; some metrics are limited.",
  process_privilege_missing: "The account lacks the PROCESS privilege; session and transaction details are limited.",
  deadlocks_counter_unavailable: "The deadlock counter is unavailable on this server version.",
  slow_queries_unavailable: "Slow query summaries are unavailable for this connection.",
  replication_status_denied: "The account cannot read replication status.",
  session_tx_details_unavailable: "Session transaction details are unavailable for this account.",
  query_result_truncated: "A metrics query returned more rows than allowed; some details were truncated.",
  unsupported_engine: "This connection type is not supported for collection.",
  database_size_restricted: "Some databases were skipped because the account cannot read their size.",
  tps_explicit_transactions_only: "TPS only counts explicit commits and rollbacks on MySQL.",
  unknown: "A capability limitation was reported for this connection."
};
var AFFECTED_METRICS = {
  query_result_truncated: ["qps"],
  tps_explicit_transactions_only: ["tps"],
  database_size_restricted: ["total_size_bytes"]
};
function limitationMessage(code) {
  return MESSAGES[code] ?? MESSAGES.unknown;
}
function toCapabilityLimitations(codes) {
  const seen = /* @__PURE__ */ new Set();
  const result = [];
  for (const code of codes) {
    if (seen.has(code)) continue;
    seen.add(code);
    result.push({
      code,
      message: limitationMessage(code),
      affectedMetrics: AFFECTED_METRICS[code] ?? []
    });
  }
  return result;
}
function mergeLimitationCodes(...groups) {
  const seen = /* @__PURE__ */ new Set();
  const result = [];
  for (const group of groups) {
    if (!group) continue;
    for (const code of group) {
      if (seen.has(code)) continue;
      seen.add(code);
      result.push(code);
    }
  }
  return result;
}

// src/sampler.ts
var Sampler = class {
  constructor(options) {
    this.options = options;
    this.clock = options.clock ?? Date.now;
    this.maxConcurrent = Math.max(1, options.maxConcurrent ?? 2);
    this.startupStaggerMs = Math.max(0, options.startupStaggerMs ?? 2e3);
    this.maxFailureBackoffMs = Math.max(1e3, options.maxFailureBackoffMs ?? 30 * 6e4);
  }
  clock;
  maxConcurrent;
  startupStaggerMs;
  maxFailureBackoffMs;
  entries = /* @__PURE__ */ new Map();
  waiters = [];
  timer = null;
  active = 0;
  started = false;
  disposed = false;
  lastRoundAt = null;
  start() {
    if (this.disposed || this.started) return;
    this.started = true;
    this.pump();
    this.scheduleTick();
  }
  stop() {
    this.disposed = true;
    this.started = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.entries.clear();
    for (const wake of this.waiters.splice(0)) wake();
  }
  /** Replaces the scheduled connection set. Existing entries keep their timers and backoff. */
  setConnections(ids) {
    if (this.disposed) return;
    const desired = new Set(ids);
    for (const id of [...this.entries.keys()]) {
      if (!desired.has(id)) this.entries.delete(id);
    }
    const now = this.clock();
    let newIndex = 0;
    for (const id of desired) {
      if (this.entries.has(id)) continue;
      this.entries.set(id, {
        id,
        nextDueAt: now + newIndex * this.startupStaggerMs,
        running: null,
        failureCount: 0
      });
      newIndex += 1;
    }
    this.pump();
    this.scheduleTick();
  }
  /** Applies an interval change immediately to connections that are not running. */
  onSettingsChanged() {
    if (this.disposed) return;
    const now = this.clock();
    const intervalMs = this.options.getIntervalSec() * 1e3;
    for (const entry of this.entries.values()) {
      if (entry.running) continue;
      entry.nextDueAt = Math.min(entry.nextDueAt, now + intervalMs);
    }
    this.pump();
    this.scheduleTick();
  }
  noteRoundAt(timestamp) {
    if (timestamp !== null) this.lastRoundAt = timestamp;
  }
  status() {
    let nextRoundAt = null;
    for (const entry of this.entries.values()) {
      if (entry.running) continue;
      if (nextRoundAt === null || entry.nextDueAt < nextRoundAt) nextRoundAt = entry.nextDueAt;
    }
    return { lastRoundAt: this.lastRoundAt, nextRoundAt };
  }
  /** Collects one connection (or all scheduled connections) now; merges with in-flight rounds. */
  async collectNow(connectionId) {
    if (this.disposed) return [];
    if (connectionId !== void 0) {
      const entry = this.entries.get(connectionId);
      if (!entry) return [false];
      return [await this.collectEntry(entry)];
    }
    const entries = [...this.entries.values()];
    return Promise.all(entries.map((entry) => this.collectEntry(entry)));
  }
  intervalMs() {
    return Math.max(1, this.options.getIntervalSec()) * 1e3;
  }
  backoffDelayMs(failureCount) {
    const intervalMs = this.intervalMs();
    const cap = Math.max(intervalMs, this.maxFailureBackoffMs);
    return Math.min(intervalMs * 2 ** Math.max(1, failureCount), cap);
  }
  acquireSlot() {
    if (this.active < this.maxConcurrent) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.waiters.push(resolve);
    });
  }
  releaseSlot() {
    const next = this.waiters.shift();
    if (next) next();
    else this.active = Math.max(0, this.active - 1);
  }
  collectEntry(entry) {
    if (entry.running) return entry.running;
    const run = (async () => {
      await this.acquireSlot();
      if (this.disposed || this.entries.get(entry.id) !== entry) {
        this.releaseSlot();
        entry.running = null;
        this.pump();
        this.scheduleTick();
        return false;
      }
      let ok = false;
      try {
        ok = await this.options.onCollect(entry.id);
      } catch {
        ok = false;
      }
      this.releaseSlot();
      if (this.disposed || this.entries.get(entry.id) !== entry) {
        entry.running = null;
        this.pump();
        this.scheduleTick();
        return false;
      }
      const now = this.clock();
      this.lastRoundAt = now;
      if (ok) {
        entry.failureCount = 0;
        entry.nextDueAt = now + this.intervalMs();
      } else {
        entry.failureCount += 1;
        entry.nextDueAt = now + this.backoffDelayMs(entry.failureCount);
      }
      entry.running = null;
      this.pump();
      this.scheduleTick();
      return ok;
    })();
    entry.running = run;
    return run;
  }
  pump() {
    if (!this.started || this.disposed) return;
    const now = this.clock();
    const due = [...this.entries.values()].filter((entry) => !entry.running && entry.nextDueAt <= now).sort((left, right) => left.nextDueAt - right.nextDueAt);
    for (const entry of due) {
      if (this.active >= this.maxConcurrent) break;
      void this.collectEntry(entry);
    }
  }
  scheduleTick() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.started || this.disposed) return;
    if (this.active >= this.maxConcurrent) return;
    const now = this.clock();
    let earliest = null;
    for (const entry of this.entries.values()) {
      if (entry.running) continue;
      if (earliest === null || entry.nextDueAt < earliest) earliest = entry.nextDueAt;
    }
    if (earliest === null) return;
    const delay = Math.max(0, earliest - now);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.pump();
      this.scheduleTick();
    }, delay);
  }
};

// src/settings-store.ts
var import_node_fs3 = require("node:fs");
var import_node_path3 = require("node:path");
function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}
function clampInteger(value, min, max, fallback) {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}
function sanitizeConnectionEntry(value) {
  if (!isRecord(value)) return null;
  const enabled = value.enabled === true;
  const environment = value.environment === "production" || value.environment === "development" ? value.environment : "development";
  return { enabled, environment };
}
function sanitizeSettings(raw) {
  if (!isRecord(raw)) return clone(DEFAULT_SETTINGS);
  const connections = {};
  if (isRecord(raw.connections)) {
    for (const [id, entry] of Object.entries(raw.connections)) {
      if (!id.trim()) continue;
      const clean = sanitizeConnectionEntry(entry);
      if (clean) connections[id] = clean;
    }
  }
  const dbxMcpPath = typeof raw.dbxMcpPath === "string" && raw.dbxMcpPath.trim() ? raw.dbxMcpPath.trim() : null;
  return {
    sampleIntervalSec: clampInteger(
      raw.sampleIntervalSec,
      MIN_SAMPLE_INTERVAL_SEC,
      MAX_SAMPLE_INTERVAL_SEC,
      DEFAULT_SETTINGS.sampleIntervalSec
    ),
    retentionDays: clampInteger(
      raw.retentionDays,
      MIN_RETENTION_DAYS,
      MAX_RETENTION_DAYS,
      DEFAULT_SETTINGS.retentionDays
    ),
    connections,
    dbxMcpPath
  };
}
var UPDATE_KEYS = /* @__PURE__ */ new Set(["sampleIntervalSec", "retentionDays", "connections", "dbxMcpPath"]);
var CONNECTION_PATCH_KEYS = /* @__PURE__ */ new Set(["enabled", "environment"]);
function validateSettingsUpdate(raw, knownConnections) {
  if (!isRecord(raw)) throw new ServiceFailureError("invalid_request", "Settings update must be an object.");
  for (const key of Object.keys(raw)) {
    if (!UPDATE_KEYS.has(key)) throw new ServiceFailureError("invalid_request", `Unknown settings field: ${key}`);
  }
  const update = {};
  if ("sampleIntervalSec" in raw) {
    const value = raw.sampleIntervalSec;
    if (typeof value !== "number" || !Number.isInteger(value) || value < MIN_SAMPLE_INTERVAL_SEC || value > MAX_SAMPLE_INTERVAL_SEC) {
      throw new ServiceFailureError(
        "invalid_request",
        `sampleIntervalSec must be an integer between ${MIN_SAMPLE_INTERVAL_SEC} and ${MAX_SAMPLE_INTERVAL_SEC}.`
      );
    }
    update.sampleIntervalSec = value;
  }
  if ("retentionDays" in raw) {
    const value = raw.retentionDays;
    if (typeof value !== "number" || !Number.isInteger(value) || value < MIN_RETENTION_DAYS || value > MAX_RETENTION_DAYS) {
      throw new ServiceFailureError(
        "invalid_request",
        `retentionDays must be an integer between ${MIN_RETENTION_DAYS} and ${MAX_RETENTION_DAYS}.`
      );
    }
    update.retentionDays = value;
  }
  if ("dbxMcpPath" in raw) {
    const value = raw.dbxMcpPath;
    if (value !== null && typeof value !== "string") {
      throw new ServiceFailureError("invalid_request", "dbxMcpPath must be a string or null.");
    }
    if (typeof value === "string" && value.length > 4096) {
      throw new ServiceFailureError("invalid_request", "dbxMcpPath is too long.");
    }
    update.dbxMcpPath = typeof value === "string" && value.trim() ? value.trim() : null;
  }
  if ("connections" in raw) {
    const value = raw.connections;
    if (!isRecord(value)) throw new ServiceFailureError("invalid_request", "connections must be an object.");
    const connections = {};
    for (const [id, patch] of Object.entries(value)) {
      if (!id.trim()) throw new ServiceFailureError("invalid_request", "Connection id must not be empty.");
      if (!isRecord(patch)) {
        throw new ServiceFailureError("invalid_request", `Connection settings for ${id} must be an object.`);
      }
      for (const key of Object.keys(patch)) {
        if (!CONNECTION_PATCH_KEYS.has(key)) {
          throw new ServiceFailureError("invalid_request", `Unknown connection settings field: ${key}`);
        }
      }
      const known = knownConnections.get(id);
      if (!known) throw new ServiceFailureError("invalid_request", `Unknown connection: ${id}`);
      if (!known.supported) throw new ServiceFailureError("unsupported_engine", `Connection type is not supported: ${id}`);
      const clean = {};
      if ("enabled" in patch) {
        if (typeof patch.enabled !== "boolean") {
          throw new ServiceFailureError("invalid_request", "enabled must be a boolean.");
        }
        clean.enabled = patch.enabled;
      }
      if ("environment" in patch) {
        if (patch.environment !== "development" && patch.environment !== "production") {
          throw new ServiceFailureError("invalid_request", "environment must be development or production.");
        }
        clean.environment = patch.environment;
      }
      connections[id] = clean;
    }
    update.connections = connections;
  }
  return update;
}
function mergeSettings(current, update) {
  const connections = clone(current.connections);
  if (update.connections) {
    for (const [id, patch] of Object.entries(update.connections)) {
      const existing = connections[id] ?? { enabled: false, environment: "development" };
      connections[id] = {
        enabled: patch.enabled ?? existing.enabled,
        environment: patch.environment ?? existing.environment
      };
    }
  }
  return {
    sampleIntervalSec: update.sampleIntervalSec ?? current.sampleIntervalSec,
    retentionDays: update.retentionDays ?? current.retentionDays,
    connections,
    dbxMcpPath: update.dbxMcpPath !== void 0 ? update.dbxMcpPath : current.dbxMcpPath
  };
}
var SettingsStore = class {
  settings;
  path;
  dataDir;
  constructor(dataDir2) {
    this.dataDir = dataDir2;
    this.path = (0, import_node_path3.join)(dataDir2, "settings.json");
    this.settings = this.load();
  }
  get() {
    return clone(this.settings);
  }
  update(update) {
    this.settings = mergeSettings(this.settings, update);
    this.save(this.settings);
    return this.get();
  }
  load() {
    if (!(0, import_node_fs3.existsSync)(this.path)) return clone(DEFAULT_SETTINGS);
    try {
      const parsed = JSON.parse((0, import_node_fs3.readFileSync)(this.path, "utf8"));
      if (!isRecord(parsed)) throw new Error("settings root is not an object");
      return sanitizeSettings(parsed);
    } catch {
      try {
        (0, import_node_fs3.copyFileSync)(this.path, `${this.path}.corrupt-${Date.now()}`);
      } catch {
      }
      const defaults = clone(DEFAULT_SETTINGS);
      try {
        this.save(defaults);
      } catch {
      }
      return defaults;
    }
  }
  save(settings) {
    (0, import_node_fs3.mkdirSync)(this.dataDir, { recursive: true });
    const tempPath = `${this.path}.${process.pid}.${Date.now()}.tmp`;
    try {
      (0, import_node_fs3.writeFileSync)(tempPath, `${JSON.stringify(settings, null, 2)}
`, "utf8");
      (0, import_node_fs3.renameSync)(tempPath, this.path);
    } catch (error) {
      try {
        (0, import_node_fs3.unlinkSync)(tempPath);
      } catch {
      }
      throw error;
    }
  }
};

// src/trend.ts
var MAX_SERIES_POINTS = 600;
function average(values) {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
function mergeRanges(ranges) {
  if (ranges.length === 0) return [];
  const sorted = [...ranges].sort((left, right) => left.from - right.from);
  const merged = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (last && range.from <= last.to) {
      last.to = Math.max(last.to, range.to);
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}
function computeGaps(samples, from, to) {
  if (to <= from) return [];
  const inRange = [...samples].filter((sample) => sample.timestamp < to).sort((left, right) => left.timestamp - right.timestamp);
  if (inRange.length === 0) return [{ from, to }];
  const gaps = [];
  const first = inRange[0];
  const firstIntervalMs = first.intervalSec * 1e3;
  if (first.timestamp - from > firstIntervalMs) {
    gaps.push({ from, to: first.timestamp });
  }
  for (let index = 0; index < inRange.length - 1; index += 1) {
    const previous = inRange[index];
    const next = inRange[index + 1];
    const expectedMax = Math.max(previous.intervalSec, next.intervalSec) * 1e3;
    const distance = next.timestamp - previous.timestamp;
    if (distance > expectedMax) {
      const gapFrom = Math.max(from, previous.timestamp + previous.intervalSec * 1e3);
      const gapTo = Math.min(to, next.timestamp);
      if (gapTo > gapFrom) gaps.push({ from: gapFrom, to: gapTo });
    }
  }
  const last = inRange.at(-1);
  const coveredUntil = last.timestamp + last.intervalSec * 1e3;
  if (to > coveredUntil) {
    gaps.push({ from: Math.max(from, coveredUntil), to });
  }
  return mergeRanges(gaps.filter((gap) => gap.to > gap.from));
}
function samplesForMetric(samples, metric) {
  if (metric === "total_size_bytes") {
    return samples.filter(
      (sample) => sample.scope === "capacity" || sample.scope !== "replication" && sample.values[metric] !== null
    );
  }
  if (metric === "replication_lag_sec") {
    return samples.filter(
      (sample) => sample.scope === "replication" || sample.scope !== "capacity" && sample.values[metric] !== null
    );
  }
  return samples.filter((sample) => sample.scope === void 0 || sample.scope === "core");
}
function expectedCadenceSec(samples, fallback) {
  const intervals = samples.map((sample) => sample.intervalSec).filter((value) => Number.isFinite(value) && value > 0);
  return intervals.length > 0 ? Math.min(...intervals) : fallback;
}
function buildSeriesResponse(query, samples, metric = query.metric) {
  if (!Number.isFinite(query.from) || !Number.isFinite(query.to) || query.to <= query.from) {
    throw new ServiceFailureError("invalid_request", "from must be earlier than to.");
  }
  if (!METRIC_KEYS.includes(query.metric)) {
    throw new ServiceFailureError("invalid_request", "Unknown metric.");
  }
  const selected = samplesForMetric(samples, query.metric);
  const rangeMs = query.to - query.from;
  const defaultStepSec = query.metric === "total_size_bytes" ? expectedCadenceSec(selected, 3600) : query.metric === "replication_lag_sec" ? expectedCadenceSec(selected, 3600) : Math.max(60, Math.ceil(rangeMs / 1e3 / MAX_SERIES_POINTS));
  let stepSec = query.stepSec ?? defaultStepSec;
  if (!Number.isFinite(stepSec) || stepSec <= 0) {
    throw new ServiceFailureError("invalid_request", "stepSec must be a positive number.");
  }
  stepSec = Math.max(1, Math.trunc(stepSec));
  const minimumStepSec = Math.ceil(rangeMs / 1e3 / MAX_SERIES_POINTS);
  if (stepSec < minimumStepSec) stepSec = Math.max(1, minimumStepSec);
  const stepMs = stepSec * 1e3;
  const bucketCount = Math.max(1, Math.ceil(rangeMs / stepMs));
  const points = [];
  for (let index = 0; index < bucketCount; index += 1) {
    const bucketStart = query.from + index * stepMs;
    const bucketEnd = Math.min(bucketStart + stepMs, query.to);
    const values = [];
    for (const sample of selected) {
      if (sample.timestamp < bucketStart || sample.timestamp >= bucketEnd) continue;
      const value = sample.values[metric];
      if (typeof value === "number" && Number.isFinite(value)) values.push(value);
    }
    points.push({ timestamp: bucketStart, value: average(values) });
  }
  return {
    connectionId: query.connectionId,
    metric,
    from: query.from,
    to: query.to,
    stepSec,
    points,
    gaps: computeGaps(selected, query.from, query.to)
  };
}
function medianResponseMs(samples) {
  const values = samples.map((sample) => sample.values.response_ms).filter((value) => typeof value === "number" && Number.isFinite(value)).sort((left, right) => left - right);
  if (values.length === 0) return null;
  const middle = Math.floor(values.length / 2);
  if (values.length % 2 === 1) return values[middle];
  return (values[middle - 1] + values[middle]) / 2;
}

// src/observatory-service.ts
var SLOW_QUERY_INTERVAL_MS = 15 * 6e4;
var CAPACITY_INTERVAL_MS = 60 * 6e4;
var REPLICATION_INTERVAL_MS = 60 * 6e4;
var REPLICATION_ACTIVE_INTERVAL_MS = 15 * 6e4;
var OPTIONAL_RETRY_MS = 60 * 6e4;
var TABLE_CACHE_TTL_MS = 60 * 6e4;
var DAY_MS2 = 864e5;
function clone2(value) {
  return JSON.parse(JSON.stringify(value));
}
function defaultCadence() {
  return {
    lastSlowQueriesAt: null,
    lastCapacityAt: null,
    lastReplicationProbeAt: null,
    retryAfter: {},
    replicationConfigured: false
  };
}
function messageOf3(error) {
  return error instanceof Error ? error.message : String(error);
}
function optionalFailureCode(error, fallback) {
  return classifyMetricsQueryError(messageOf3(error)) ?? fallback;
}
function emptyCapacity(connectionId) {
  return {
    connectionId,
    capturedAt: null,
    databases: [],
    totalSizeBytes: null,
    tablesDatabase: null,
    tables: [],
    limitations: []
  };
}
function emptySlowQueries(connectionId) {
  return { connectionId, capturedAt: null, entries: [], limitations: [] };
}
function emptyBlocking(connectionId) {
  return { connectionId, capturedAt: null, entries: [], limitations: [] };
}
function toFailure2(error) {
  const candidate = error;
  if (candidate && typeof candidate.toFailure === "function") {
    try {
      const failure2 = candidate.toFailure();
      if (failure2 && typeof failure2.code === "string") return failure2;
    } catch {
    }
  }
  const message = error instanceof Error ? error.message : String(error);
  return { code: "unknown", message: sanitizeErrorMessage(message) };
}
function writeJsonAtomic(path, value) {
  (0, import_node_fs4.mkdirSync)((0, import_node_path4.dirname)(path), { recursive: true });
  const tempPath = `${path}.${process.pid}.${Date.now()}.tmp`;
  try {
    (0, import_node_fs4.writeFileSync)(tempPath, `${JSON.stringify(value)}
`, "utf8");
    (0, import_node_fs4.renameSync)(tempPath, path);
  } catch (error) {
    try {
      (0, import_node_fs4.unlinkSync)(tempPath);
    } catch {
    }
    throw error;
  }
}
var ObservatoryService = class {
  dataDir;
  version;
  clock;
  collector;
  createClient;
  settingsStore;
  historyStore;
  sampler;
  client;
  connectionRecords = /* @__PURE__ */ new Map();
  connectionsFetchedAt = null;
  runtime = /* @__PURE__ */ new Map();
  latestSamples = /* @__PURE__ */ new Map();
  limitationSources = /* @__PURE__ */ new Map();
  replication = /* @__PURE__ */ new Map();
  alertState = createEmptyAlertState();
  started = false;
  pendingLastRoundAt = null;
  constructor(options) {
    this.dataDir = options.dataDir;
    this.version = options.version;
    this.clock = options.clock ?? Date.now;
    this.collector = options.collector;
    this.createClient = options.createClient ?? ((customPath) => new DbxMcpClient({ customPath }));
    this.settingsStore = new SettingsStore(this.dataDir);
    this.historyStore = new HistoryStore(this.dataDir);
    this.client = this.createClient(this.settingsStore.get().dbxMcpPath);
    this.loadConnectionsCache();
    this.loadPersistedState();
    this.sampler = new Sampler({
      clock: this.clock,
      maxConcurrent: options.samplerOptions?.maxConcurrent ?? 2,
      startupStaggerMs: options.samplerOptions?.startupStaggerMs ?? 2e3,
      maxFailureBackoffMs: options.samplerOptions?.maxFailureBackoffMs ?? 30 * 6e4,
      getIntervalSec: () => this.settingsStore.get().sampleIntervalSec,
      onCollect: (connectionId) => this.collectConnection(connectionId)
    });
    this.sampler.noteRoundAt(this.pendingLastRoundAt);
    this.syncSchedulerConnections();
  }
  async start() {
    if (this.started) return;
    this.started = true;
    this.historyStore.cleanup(this.settingsStore.get().retentionDays, this.clock());
    void this.client.probe().catch(() => void 0);
    const settings = this.settingsStore.get();
    const enabledIds = Object.entries(settings.connections).filter(([, value]) => value.enabled).map(([id]) => id);
    if (enabledIds.some((id) => !this.connectionRecords.has(id))) {
      try {
        await this.refreshConnections();
      } catch {
      }
    }
    this.syncSchedulerConnections();
    this.sampler.start();
  }
  async close() {
    this.sampler.stop();
    await this.client.close();
  }
  async queryDatabase(connectionId, sql, options) {
    const client = this.client;
    if (typeof client.query !== "function") {
      throw new ServiceFailureError("dbx_mcp_failed", "The dbx-mcp client does not support queries.");
    }
    return client.query(connectionId, sql, options);
  }
  health() {
    return {
      ok: true,
      service: PLUGIN_ID,
      version: this.version,
      dbxMcp: this.client.getStatus()
    };
  }
  async connections({ refresh }) {
    if (!refresh && this.connectionsFetchedAt !== null) {
      return {
        connections: this.summaries(),
        fetchedAt: this.connectionsFetchedAt,
        source: "cache",
        dbxMcp: this.client.getStatus()
      };
    }
    return this.refreshConnections();
  }
  overview() {
    const settings = this.settingsStore.get();
    const sampling = this.sampler.status();
    const limitations = {};
    for (const id of this.connectionRecords.keys()) {
      limitations[id] = this.limitationsFor(id);
    }
    const latestSamples = {};
    const replication = {};
    for (const id of this.connectionRecords.keys()) {
      latestSamples[id] = this.effectiveLatestSample(id);
      replication[id] = this.replication.get(id) ?? { state: "unknown", lagSec: null };
    }
    return {
      generatedAt: this.clock(),
      connections: this.summaries(),
      latestSamples,
      alerts: Object.values(this.alertState.alerts).filter((alert) => alert.state === "firing").sort((left, right) => right.updatedAt - left.updatedAt),
      dbxMcp: this.client.getStatus(),
      sampling: {
        intervalSec: settings.sampleIntervalSec,
        lastRoundAt: sampling.lastRoundAt,
        nextRoundAt: sampling.nextRoundAt
      },
      limitations,
      replication
    };
  }
  async series(query) {
    this.requireConnection(query.connectionId);
    const from = query.from - MAX_SAMPLE_INTERVAL_SEC * 1e3;
    const samples = this.historyStore.readSamples(query.connectionId, from, query.to);
    return buildSeriesResponse(query, samples);
  }
  async slowQueries(connectionId) {
    this.requireConnection(connectionId);
    return this.historyStore.readLatest(`slow-queries:${connectionId}`)?.value ?? emptySlowQueries(connectionId);
  }
  async capacity(query) {
    const record = this.requireConnection(query.connectionId);
    const latest = this.historyStore.readLatest(`capacity:${query.connectionId}`)?.value ?? null;
    const base = latest ?? emptyCapacity(query.connectionId);
    if (query.database === void 0) return base;
    const targetDatabase = query.database;
    const knownDatabases = this.knownDatabases(record, base);
    if (!knownDatabases.has(targetDatabase)) {
      throw new ServiceFailureError("invalid_request", `Unknown database for this connection: ${targetDatabase}`);
    }
    const engine = normalizeEngine(record.dbType);
    if (engine !== "postgres") {
      return base;
    }
    const now = this.clock();
    const cacheKey = `tables:${query.connectionId}:${targetDatabase}`;
    const cached = this.historyStore.readLatest(cacheKey);
    let tables;
    let tableLimitations;
    let tableCodes;
    if (cached && now - cached.savedAt <= TABLE_CACHE_TTL_MS) {
      tables = cached.value.tables;
      tableLimitations = cached.value.limitations;
      tableCodes = tableLimitations.map((item) => item.code);
    } else {
      const connection = this.collectorConnection(record);
      const result = await this.collector.collectTableCapacity(connection, targetDatabase, { now });
      tableCodes = result.limitations ?? [];
      tableLimitations = toCapabilityLimitations(tableCodes);
      tables = (result.tables ?? []).map((table) => ({
        ...table,
        connectionId: table.connectionId || query.connectionId,
        database: table.database ?? targetDatabase,
        capturedAt: table.capturedAt || now
      }));
      this.historyStore.writeLatest(
        cacheKey,
        { tables, tablesDatabase: targetDatabase, limitations: tableLimitations },
        now
      );
      this.updateLimitationSource(query.connectionId, "tables", tableCodes, now);
    }
    const mergedLimitations = mergeCapabilityLimitations(base.limitations, tableLimitations);
    const updated = {
      ...base,
      connectionId: query.connectionId,
      capturedAt: base.capturedAt ?? now,
      tablesDatabase: targetDatabase,
      tables,
      limitations: mergedLimitations
    };
    this.historyStore.writeLatest(`capacity:${query.connectionId}`, updated, now);
    return updated;
  }
  async blocking(connectionId) {
    this.requireConnection(connectionId);
    return this.historyStore.readLatest(`blocking:${connectionId}`)?.value ?? emptyBlocking(connectionId);
  }
  alerts() {
    return {
      generatedAt: this.clock(),
      alerts: Object.values(this.alertState.alerts).sort((left, right) => right.updatedAt - left.updatedAt)
    };
  }
  settings() {
    const settings = this.settingsStore.get();
    return { settings, estimatedDailyCalls: estimateDailyCalls(settings, this.estimateContext()) };
  }
  async updateSettings(update) {
    const known = /* @__PURE__ */ new Map();
    for (const record of this.connectionRecords.values()) {
      known.set(record.id, { supported: normalizeEngine(record.dbType) !== null });
    }
    const validated = validateSettingsUpdate(update, known);
    const before = this.settingsStore.get();
    const next = this.settingsStore.update(validated);
    if (before.dbxMcpPath !== next.dbxMcpPath) {
      await this.rebuildClient(next.dbxMcpPath);
    }
    if (before.retentionDays !== next.retentionDays) {
      this.historyStore.cleanup(next.retentionDays, this.clock());
    }
    this.syncSchedulerConnections();
    this.sampler.onSettingsChanged();
    return this.settings();
  }
  async sampleNow(request) {
    if (request.connectionId !== void 0) {
      const record = this.requireConnection(request.connectionId);
      if (normalizeEngine(record.dbType) === null) {
        throw new ServiceFailureError("unsupported_engine", "This connection type is not supported.");
      }
      const connSettings = connectionSettings(this.settingsStore.get(), request.connectionId);
      if (!connSettings.enabled) {
        throw new ServiceFailureError("invalid_request", "This connection is disabled.");
      }
      this.syncSchedulerConnections();
      await this.sampler.collectNow(request.connectionId);
    } else {
      this.syncSchedulerConnections();
      await this.sampler.collectNow();
    }
    return this.overview();
  }
  effectiveLatestSample(connectionId) {
    const sample = this.latestSamples.get(connectionId);
    if (!sample) return null;
    const values = { ...sample.values };
    const capacity = this.historyStore.readLatest(`capacity:${connectionId}`)?.value;
    if (capacity?.totalSizeBytes !== null && capacity?.totalSizeBytes !== void 0) {
      values.total_size_bytes = capacity.totalSizeBytes;
    }
    const replication = this.replication.get(connectionId);
    if (replication?.lagSec !== null && replication?.lagSec !== void 0) {
      values.replication_lag_sec = replication.lagSec;
    }
    return { ...sample, values };
  }
  estimateContext() {
    const connections = {};
    for (const [id, record] of this.connectionRecords) {
      const core = this.historyStore.readLatest(`core:${id}`)?.value;
      const replication = this.replication.get(id);
      connections[id] = {
        engine: normalizeEngine(record.dbType),
        slowQueriesAvailable: core?.collectorState?.slowQueriesUsable ?? true,
        replicationConfigured: replication !== void 0 && replication.state !== "not_configured"
      };
    }
    return { connections };
  }
  requireConnection(connectionId) {
    const record = this.connectionRecords.get(connectionId);
    if (!record) throw new ServiceFailureError("not_found", "Unknown connection.");
    return record;
  }
  collectorConnection(record) {
    const engine = normalizeEngine(record.dbType);
    if (!engine) throw new ServiceFailureError("unsupported_engine", "This connection type is not supported.");
    return { id: record.id, engine, dbType: record.dbType, database: record.database };
  }
  summaries() {
    const settings = this.settingsStore.get();
    return [...this.connectionRecords.values()].map((record) => {
      const engine = normalizeEngine(record.dbType);
      const supported = engine !== null;
      const connSettings = connectionSettings(settings, record.id);
      const enabled = supported && connSettings.enabled;
      const runtime = this.runtimeState(record.id);
      let status = "unknown";
      if (!supported) status = "unsupported";
      else if (!enabled) status = "disabled";
      else if (runtime.lastError) status = "error";
      else if (runtime.lastSampleAt !== null) status = "connected";
      return {
        id: record.id,
        name: record.name,
        engine,
        dbType: record.dbType,
        host: record.host,
        port: record.port,
        database: record.database,
        groupPath: record.groupPath,
        note: record.note,
        supported,
        enabled,
        environment: connSettings.environment,
        status,
        lastError: runtime.lastError,
        serverVersion: runtime.serverVersion,
        lastSampleAt: runtime.lastSampleAt
      };
    });
  }
  runtimeState(connectionId) {
    let state = this.runtime.get(connectionId);
    if (!state) {
      state = { lastError: null, serverVersion: null, lastSampleAt: null };
      this.runtime.set(connectionId, state);
    }
    return state;
  }
  async refreshConnections() {
    const records = await this.client.listConnections();
    this.connectionRecords.clear();
    for (const record of records) this.connectionRecords.set(record.id, record);
    this.connectionsFetchedAt = this.clock();
    this.persistConnectionsCache();
    this.syncSchedulerConnections();
    return {
      connections: this.summaries(),
      fetchedAt: this.connectionsFetchedAt,
      source: "dbx_mcp",
      dbxMcp: this.client.getStatus()
    };
  }
  persistConnectionsCache() {
    const cache = {
      fetchedAt: this.connectionsFetchedAt ?? this.clock(),
      connections: [...this.connectionRecords.values()].map(({ note: _note, ...rest }) => rest)
    };
    writeJsonAtomic((0, import_node_path4.join)(this.dataDir, "connections.json"), cache);
  }
  loadConnectionsCache() {
    const path = (0, import_node_path4.join)(this.dataDir, "connections.json");
    if (!(0, import_node_fs4.existsSync)(path)) return;
    try {
      const parsed = JSON.parse((0, import_node_fs4.readFileSync)(path, "utf8"));
      if (typeof parsed.fetchedAt !== "number" || !Array.isArray(parsed.connections)) return;
      for (const item of parsed.connections) {
        if (!item || typeof item.id !== "string" || typeof item.name !== "string") continue;
        this.connectionRecords.set(item.id, {
          id: item.id,
          name: item.name,
          dbType: typeof item.dbType === "string" ? item.dbType : "",
          host: typeof item.host === "string" ? item.host : null,
          port: typeof item.port === "number" ? item.port : null,
          database: typeof item.database === "string" ? item.database : null,
          groupPath: Array.isArray(item.groupPath) ? item.groupPath.filter((part) => typeof part === "string") : [],
          note: null
        });
      }
      this.connectionsFetchedAt = parsed.fetchedAt;
    } catch {
    }
  }
  loadPersistedState() {
    for (const id of this.connectionRecords.keys()) {
      const core = this.historyStore.readLatest(`core:${id}`)?.value;
      if (core) {
        const values = { ...emptyMetricValues(), ...core.values };
        this.latestSamples.set(id, { timestamp: core.timestamp, connectionId: id, values });
        const runtime = this.runtimeState(id);
        runtime.lastSampleAt = core.timestamp;
        runtime.serverVersion = core.serverVersion;
      }
      const storedLimitations = this.historyStore.readLatest(`limitations:${id}`)?.value;
      if (storedLimitations?.sources) this.limitationSources.set(id, clone2(storedLimitations.sources));
      const replication = this.historyStore.readLatest(`replication:${id}`)?.value;
      if (replication) this.replication.set(id, replication);
    }
    const alertState = this.historyStore.readLatest("alert-state")?.value;
    if (alertState && typeof alertState === "object" && alertState.alerts && alertState.rules && alertState.lastUptimeByConnection) {
      this.alertState = alertState;
    }
    let latestRound = null;
    for (const sample of this.latestSamples.values()) {
      if (latestRound === null || sample.timestamp > latestRound) latestRound = sample.timestamp;
    }
    this.pendingLastRoundAt = latestRound;
  }
  syncSchedulerConnections() {
    const settings = this.settingsStore.get();
    const ids = [];
    for (const record of this.connectionRecords.values()) {
      const connSettings = connectionSettings(settings, record.id);
      if (normEngine(record.dbType) && connSettings.enabled) ids.push(record.id);
    }
    this.sampler.setConnections(ids);
  }
  knownDatabases(record, base) {
    const names = /* @__PURE__ */ new Set();
    for (const database of base.databases) names.add(database.database);
    if (record.database) names.add(record.database);
    return names;
  }
  limitationsFor(connectionId) {
    const sources = this.limitationSources.get(connectionId);
    if (!sources) return [];
    const codes = mergeLimitationCodes(...Object.values(sources));
    return toCapabilityLimitations(codes);
  }
  updateLimitationSource(connectionId, source, codes, now) {
    const sources = this.limitationSources.get(connectionId) ?? {};
    sources[source] = [...codes];
    this.limitationSources.set(connectionId, sources);
    this.historyStore.writeLatest(`limitations:${connectionId}`, { sources }, now);
  }
  saveAlertState(now) {
    this.historyStore.writeLatest("alert-state", this.alertState, now);
  }
  async rebuildClient(customPath) {
    const oldClient = this.client;
    this.client = this.createClient(customPath);
    await oldClient.close().catch(() => void 0);
    void this.client.probe().catch(() => void 0);
  }
  async collectConnection(connectionId) {
    const record = this.connectionRecords.get(connectionId);
    if (!record) return false;
    const settings = this.settingsStore.get();
    const connSettings = connectionSettings(settings, connectionId);
    const engine = normalizeEngine(record.dbType);
    if (!engine || !connSettings.enabled) return true;
    const now = this.clock();
    const intervalSec = settings.sampleIntervalSec;
    const connection = this.collectorConnection(record);
    const previousCore = this.historyStore.readLatest(`core:${connectionId}`)?.value ?? null;
    try {
      const core = await this.collector.collectCore(connection, {
        now,
        intervalSec,
        previousCounters: previousCore?.counters ?? null,
        previousAt: previousCore?.timestamp ?? null,
        previousState: previousCore?.collectorState ?? null
      });
      const values = normalizeCoreMetrics(core.metrics);
      const counters = core.counters ?? emptyCollectorCounters();
      const coreLimitations = core.limitations ?? [];
      this.historyStore.appendSample(connectionId, { timestamp: now, intervalSec, scope: "core", values });
      this.historyStore.cleanup(settings.retentionDays, now);
      this.historyStore.writeLatest(
        `core:${connectionId}`,
        {
          timestamp: now,
          values,
          counters,
          serverVersion: core.serverVersion,
          limitations: coreLimitations,
          collectorState: core.state ?? previousCore?.collectorState ?? null
        },
        now
      );
      this.latestSamples.set(connectionId, { timestamp: now, connectionId, values });
      const runtime = this.runtimeState(connectionId);
      runtime.lastSampleAt = now;
      runtime.lastError = null;
      if (core.serverVersion) runtime.serverVersion = core.serverVersion;
      this.updateLimitationSource(connectionId, "core", coreLimitations, now);
      const cadence = this.readCadence(connectionId);
      const retryAfter = (source) => cadence.retryAfter?.[source] ?? 0;
      if ((cadence.lastSlowQueriesAt === null || now - cadence.lastSlowQueriesAt >= SLOW_QUERY_INTERVAL_MS) && retryAfter("slow") <= now) {
        try {
          const result = await this.collector.collectSlowQueries(connection, { now });
          if (result.ok === false) {
            this.markOptionalFailure(
              connectionId,
              "slow",
              result.limitations ?? ["slow_queries_unavailable"],
              cadence,
              now
            );
          } else {
            const previous = this.historyStore.readLatest(`slow-queries:${connectionId}`)?.value;
            const entries = applySlowQueryDeltas(previous?.entries ?? null, result.entries ?? [], now, connectionId);
            const response = {
              connectionId,
              capturedAt: now,
              entries,
              limitations: toCapabilityLimitations(result.limitations ?? [])
            };
            this.historyStore.writeLatest(`slow-queries:${connectionId}`, response, now);
            this.updateLimitationSource(connectionId, "slow", result.limitations ?? [], now);
            this.clearOptionalFailure(cadence, "slow");
          }
        } catch (error) {
          this.markOptionalFailure(
            connectionId,
            "slow",
            [optionalFailureCode(error, "slow_queries_unavailable")],
            cadence,
            now
          );
        }
        cadence.lastSlowQueriesAt = now;
      }
      let tableDataForAlerts = null;
      if ((cadence.lastCapacityAt === null || now - cadence.lastCapacityAt >= CAPACITY_INTERVAL_MS) && retryAfter("capacity") <= now) {
        try {
          const result = await this.collector.collectDatabaseCapacity(connection, { now });
          if (result.ok === false) {
            this.markOptionalFailure(connectionId, "capacity", result.limitations ?? ["unknown"], cadence, now);
          } else {
            const previousCapacity = this.historyStore.readLatest(`capacity:${connectionId}`)?.value;
            const databases = (result.databases ?? []).map((entry) => ({
              ...entry,
              connectionId: entry.connectionId || connectionId,
              capturedAt: entry.capturedAt || now
            }));
            const tables = result.tables === void 0 ? previousCapacity?.tables ?? [] : result.tables.map((entry) => ({
              ...entry,
              connectionId: entry.connectionId || connectionId,
              capturedAt: entry.capturedAt || now
            }));
            const tablesDatabase = result.tables === void 0 ? previousCapacity?.tablesDatabase ?? null : result.tablesDatabase ?? null;
            const responseLimitations = mergeCapabilityLimitations(
              previousCapacity?.limitations ?? [],
              toCapabilityLimitations(result.limitations ?? [])
            );
            const response = {
              connectionId,
              capturedAt: now,
              databases,
              totalSizeBytes: result.totalSizeBytes,
              tablesDatabase,
              tables,
              limitations: responseLimitations
            };
            this.historyStore.writeLatest(`capacity:${connectionId}`, response, now);
            this.updateLimitationSource(connectionId, "capacity", result.limitations ?? [], now);
            if (result.tables !== void 0 && tablesDatabase) {
              this.historyStore.writeLatest(
                `tables:${connectionId}:${tablesDatabase}`,
                { tables, tablesDatabase, limitations: toCapabilityLimitations(result.limitations ?? []) },
                now
              );
            }
            this.historyStore.appendSample(connectionId, {
              timestamp: now,
              intervalSec: Math.max(intervalSec, CAPACITY_INTERVAL_MS / 1e3),
              scope: "capacity",
              values: { ...emptyMetricValues(), total_size_bytes: result.totalSizeBytes }
            });
            tableDataForAlerts = tables.length > 0 ? tables : null;
            this.clearOptionalFailure(cadence, "capacity");
          }
        } catch (error) {
          this.markOptionalFailure(
            connectionId,
            "capacity",
            [optionalFailureCode(error, "unknown")],
            cadence,
            now
          );
        }
        cadence.lastCapacityAt = now;
      }
      if (values.lock_waiters !== null && values.lock_waiters > 0 && retryAfter("blocking") <= now) {
        try {
          const result = await this.collector.collectBlocking(connection, { now });
          if (result.ok === false) {
            this.markOptionalFailure(
              connectionId,
              "blocking",
              result.limitations ?? ["session_tx_details_unavailable"],
              cadence,
              now
            );
          } else {
            const response = {
              connectionId,
              capturedAt: now,
              entries: (result.entries ?? []).map((entry) => ({
                ...entry,
                connectionId: entry.connectionId || connectionId,
                capturedAt: entry.capturedAt || now
              })),
              limitations: toCapabilityLimitations(result.limitations ?? [])
            };
            this.historyStore.writeLatest(`blocking:${connectionId}`, response, now);
            this.updateLimitationSource(connectionId, "blocking", result.limitations ?? [], now);
            this.clearOptionalFailure(cadence, "blocking");
          }
        } catch (error) {
          this.markOptionalFailure(
            connectionId,
            "blocking",
            [optionalFailureCode(error, "session_tx_details_unavailable")],
            cadence,
            now
          );
        }
      }
      const replicationInterval = cadence.replicationConfigured ? REPLICATION_ACTIVE_INTERVAL_MS : REPLICATION_INTERVAL_MS;
      if ((cadence.lastReplicationProbeAt === null || now - cadence.lastReplicationProbeAt >= replicationInterval) && retryAfter("replication") <= now) {
        try {
          const result = await this.collector.collectReplication(connection, { now });
          if (result.ok === false) {
            this.markOptionalFailure(
              connectionId,
              "replication",
              result.limitations ?? ["replication_status_denied"],
              cadence,
              now
            );
          } else {
            const status = { state: result.state, lagSec: result.lagSec };
            this.replication.set(connectionId, status);
            this.historyStore.writeLatest(`replication:${connectionId}`, status, now);
            this.updateLimitationSource(connectionId, "replication", result.limitations ?? [], now);
            cadence.replicationConfigured = result.state !== "not_configured";
            this.historyStore.appendSample(connectionId, {
              timestamp: now,
              intervalSec: Math.max(
                intervalSec,
                cadence.replicationConfigured ? REPLICATION_ACTIVE_INTERVAL_MS / 1e3 : REPLICATION_INTERVAL_MS / 1e3
              ),
              scope: "replication",
              values: { ...emptyMetricValues(), replication_lag_sec: result.lagSec }
            });
            this.clearOptionalFailure(cadence, "replication");
          }
        } catch (error) {
          this.markOptionalFailure(
            connectionId,
            "replication",
            [optionalFailureCode(error, "replication_status_denied")],
            cadence,
            now
          );
        }
        cadence.lastReplicationProbeAt = now;
      }
      this.writeCadence(connectionId, cadence, now);
      const capacitySnapshot = this.historyStore.readLatest(`capacity:${connectionId}`)?.value;
      const tablesForAlerts = tableDataForAlerts ?? capacitySnapshot?.tables ?? null;
      const recentSamples = this.historyStore.readSamples(connectionId, now - DAY_MS2, now + 1);
      const replicationCadenceSec = Math.max(
        intervalSec,
        cadence.replicationConfigured ? REPLICATION_ACTIVE_INTERVAL_MS / 1e3 : REPLICATION_INTERVAL_MS / 1e3
      );
      this.alertState = evaluateAlerts(this.alertState, {
        connectionId,
        environment: connSettings.environment,
        now,
        intervalSec,
        metrics: values,
        failure: null,
        replication: this.replication.get(connectionId) ?? null,
        tables: tablesForAlerts,
        medianResponseMs24h: medianResponseMs(recentSamples),
        longestLockWaitSec: core.longestLockWaitSec ?? null,
        longestIdleInTxSec: core.longestIdleInTxSec ?? null,
        cacheAccessesDelta: core.cacheAccessesDelta ?? null,
        tempTablesDelta: core.tempTablesDelta ?? null,
        replicationIntervalSec: replicationCadenceSec
      });
      this.saveAlertState(now);
      return true;
    } catch (error) {
      const failure2 = toFailure2(error);
      const runtime = this.runtimeState(connectionId);
      if (failure2.code === "connection_failed" || failure2.code === "connection_denied" || failure2.code === "query_failed") {
        runtime.lastError = failure2;
      }
      const cadence = this.readCadence(connectionId);
      this.alertState = evaluateAlerts(this.alertState, {
        connectionId,
        environment: connSettings.environment,
        now,
        intervalSec,
        metrics: null,
        failure: failure2,
        replication: this.replication.get(connectionId) ?? null,
        tables: null,
        medianResponseMs24h: null,
        replicationIntervalSec: cadence.replicationConfigured ? REPLICATION_ACTIVE_INTERVAL_MS / 1e3 : REPLICATION_INTERVAL_MS / 1e3
      });
      this.saveAlertState(now);
      return false;
    }
  }
  markOptionalFailure(connectionId, source, codes, cadence, now) {
    this.updateLimitationSource(connectionId, source, codes, now);
    cadence.retryAfter = { ...cadence.retryAfter ?? {}, [source]: now + OPTIONAL_RETRY_MS };
  }
  clearOptionalFailure(cadence, source) {
    if (!cadence.retryAfter) return;
    const next = { ...cadence.retryAfter };
    delete next[source];
    cadence.retryAfter = next;
  }
  readCadence(connectionId) {
    const saved = this.historyStore.readLatest(`cadence:${connectionId}`)?.value;
    return saved ? { ...defaultCadence(), ...saved } : defaultCadence();
  }
  writeCadence(connectionId, cadence, now) {
    this.historyStore.writeLatest(`cadence:${connectionId}`, cadence, now);
  }
};
function normEngine(dbType) {
  return normalizeEngine(dbType) !== null;
}
function mergeCapabilityLimitations(first, second) {
  const byCode = /* @__PURE__ */ new Map();
  for (const item of [...first, ...second]) {
    if (!byCode.has(item.code)) byCode.set(item.code, item);
  }
  return [...byCode.values()];
}

// src/main.ts
var port = Number(process.env.VETTA_SERVICE_PORT);
var token = process.env.VETTA_DBX_TOKEN;
if (!Number.isInteger(port) || port <= 0 || !token) {
  console.error("VETTA_SERVICE_PORT and VETTA_DBX_TOKEN are required");
  process.exit(1);
}
delete process.env.VETTA_DBX_TOKEN;
var dataDir = process.env.VETTA_SERVICE_DATA_DIR ?? (0, import_node_path5.join)(process.cwd(), "service-data");
var service;
var collector = createMetricsCollector(
  (connectionId, sql, options) => service.queryDatabase(connectionId, sql, options)
);
service = new ObservatoryService({
  dataDir,
  version: "0.1.0",
  collector,
  createClient: (customPath) => new DbxMcpClient({ customPath })
});
void service.start().catch(() => void 0);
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
