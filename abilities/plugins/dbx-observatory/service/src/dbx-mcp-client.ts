import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { accessSync, constants as fsConstants, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import {
  MAX_ROWS,
  SERVICE_VERSION,
  type DbxConnection,
  type DbxErrorCode,
  type DbxMcpState,
  type DbxMcpStatus,
  type ExecuteRequest,
  type ExplainRequest,
  type ExplainResponse,
  type QueryRequest,
  type SchemaMatch,
  type ServiceFailure,
  type StatementResult,
  type TableDetail,
  type TableSummary,
} from "./contract";
import { DbxError } from "./service-error";
import { toPlan } from "./plan-tree";
import { toMatches, toStatement, toStatements, toTableDetails, toTables } from "./tool-payloads";

const DEFAULT_INITIALIZE_TIMEOUT_MS = 10_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_CLOSE_GRACE_MS = 2_000;
const DEFAULT_RESTART_BACKOFF_BASE_MS = 500;
const DEFAULT_RESTART_BACKOFF_MAX_MS = 30_000;
const MAX_ERROR_MESSAGE_CHARS = 500;

export interface LocatedDbxMcp {
  path: string;
  version: string;
}

export interface LocateDbxMcpOptions {
  customPath?: string | null;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  platform?: NodeJS.Platform;
}

export interface DbxMcpClientOptions {
  /** User-provided path, tried before the default locations. */
  customPath?: string | null;
  /** Extra environment variables for dbx-mcp. Write permission follows the user's own DBX MCP settings. */
  env?: Record<string, string | undefined>;
  /** Test hook: skip locating dbx-mcp and run this binary directly. */
  binary?: LocatedDbxMcp;
  /** Arguments passed to dbx-mcp. Defaults to ["--stdio"]. */
  args?: string[];
  initializeTimeoutMs?: number;
  requestTimeoutMs?: number;
  closeGraceMs?: number;
  restartBackoffBaseMs?: number;
  restartBackoffMaxMs?: number;
  clientInfo?: { name: string; version: string };
  locate?: (customPath: string | null) => LocatedDbxMcp;
}

export interface SchemaScope {
  database?: string;
  schema?: string;
}

interface PendingRequest {
  method: string;
  failureCode: DbxErrorCode;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as JsonRecord) : null;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Removes passwords, tokens and connection-string credentials from any text shown to the UI or Agent. */
export function sanitizeErrorMessage(raw: string): string {
  let text = raw.replace(/[\u0000-\u001f\u007f]+/gu, " ").replace(/\s+/gu, " ").trim();
  text = text.replace(/\b([a-z][a-z0-9+.-]*:\/\/)([^/\s@]+)@/giu, "$1***@");
  text = text.replace(/(^|\s)([A-Za-z0-9._-]+):([^\s@:/]{1,})@([A-Za-z0-9.-]+)/gu, "$1$2:***@$4");
  text = text.replace(
    /\b(password|passwd|pwd|secret|token|api[_-]?key)\s*([:=])\s*("[^"]*"|'[^']*'|\S+)/giu,
    "$1$2***",
  );
  text = text.replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/giu, "Bearer ***");
  if (text.length > MAX_ERROR_MESSAGE_CHARS) text = `${text.slice(0, MAX_ERROR_MESSAGE_CHARS - 1)}…`;
  return text;
}

const READ_ONLY_CODES = new Set(["MCP_READ_ONLY", "CONNECTION_READ_ONLY"]);
const DENIED_CODES = new Set([
  "CONNECTION_OUT_OF_SCOPE",
  "DATABASE_OUT_OF_SCOPE",
  "TOOL_OUT_OF_SCOPE",
  "TOOL_BLOCKED",
  "PERMISSION_DENIED",
]);
const MCP_FAILED_CODES = new Set([
  "DBX_NOT_RUNNING",
  "MCP_POLICY_UNAVAILABLE",
  "SECRET_KEY_UNAVAILABLE",
  "KEYRING_ACCESS_FAILED",
  "DATA_MIGRATION_REQUIRED",
  "CONNECTION_STORE_ERROR",
  "INVALID_ARGUMENTS",
]);
const CONNECTION_FAILED_CODES = new Set([
  "CONNECTION_NOT_FOUND",
  "CONNECTION_FAILED",
  "CONNECT_FAILED",
  "CONNECTION_REFUSED",
  "CONNECTION_TIMEOUT",
  "AUTH_FAILED",
  "AUTHENTICATION_FAILED",
]);
const QUERY_FAILED_CODES = new Set(["QUERY_FAILED", "QUERY_ERROR", "SYNTAX_ERROR", "SQL_ERROR"]);

export function extractDbxErrorCode(text: string): string | null {
  const explicit = /\bError\s*\[([A-Z][A-Z0-9_]+)\]/u.exec(text);
  if (explicit?.[1]) return explicit[1];
  const known = /\b([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\b/gu;
  let match: RegExpExecArray | null;
  while ((match = known.exec(text)) !== null) {
    const candidate = match[1];
    if (
      candidate &&
      (READ_ONLY_CODES.has(candidate) ||
        DENIED_CODES.has(candidate) ||
        MCP_FAILED_CODES.has(candidate) ||
        CONNECTION_FAILED_CODES.has(candidate) ||
        QUERY_FAILED_CODES.has(candidate))
    ) {
      return candidate;
    }
  }
  return null;
}

export function mapDbxToolError(
  text: string,
  defaultCode: DbxErrorCode,
  toolName: string,
): DbxError {
  const upstreamCode = extractDbxErrorCode(text);
  let code: DbxErrorCode = defaultCode;
  if (upstreamCode) {
    if (READ_ONLY_CODES.has(upstreamCode)) code = "read_only";
    else if (upstreamCode === "SQL_BLOCKED") code = "high_risk_blocked";
    else if (upstreamCode === "READ_ONLY_QUERY_REJECTED") code = "not_read_only";
    else if (DENIED_CODES.has(upstreamCode)) code = "connection_denied";
    else if (MCP_FAILED_CODES.has(upstreamCode)) code = "dbx_mcp_failed";
    else if (CONNECTION_FAILED_CODES.has(upstreamCode)) code = "connection_failed";
    else if (QUERY_FAILED_CODES.has(upstreamCode)) code = "query_failed";
  }
  if ((!upstreamCode || upstreamCode === "DBX_TOOL_ERROR") && /\b(connection refused|connection failed|could not connect|failed to connect|authentication failed|access denied for user|no route to host|unknown database)\b/iu.test(text)) {
    code = "connection_failed";
  }
  const cleaned = text
    .replace(/^\s*Error\s*\[[A-Z0-9_]+\]:\s*/u, "")
    .replace(/\s*SQL text omitted from user-facing error;[^\n]*/u, "");
  const reason = sanitizeErrorMessage(cleaned) || `dbx-mcp rejected ${toolName}.`;
  return new DbxError(code, reason, upstreamCode ? { upstreamCode } : {});
}

function expandHome(path: string, home: string): string {
  if (path === "~") return home;
  if (path.startsWith("~/") || path.startsWith("~\\")) return join(home, path.slice(2));
  return path;
}

function isExecutableFile(path: string, platform: NodeJS.Platform): boolean {
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return false;
    if (platform !== "win32") accessSync(path, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function readDbxMcpVersion(binaryPath: string): string | null {
  const result = spawnSync(binaryPath, ["--version"], {
    encoding: "utf8",
    timeout: 5_000,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error || result.status !== 0) return null;
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim();
  if (!output) return null;
  const match = /dbx-mcp\s+([^\s]+)/iu.exec(output);
  if (match?.[1]) return match[1];
  return output.split(/\r?\n/u)[0]?.trim() || null;
}

/** Finds dbx-mcp in the agreed order: custom path, ~/.dbx/bin, Homebrew/system bins, then PATH. */
export function locateDbxMcp(options: LocateDbxMcpOptions = {}): LocatedDbxMcp {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const home = options.homeDir ?? env.HOME ?? env.USERPROFILE ?? homedir();
  const binaryName = platform === "win32" ? "dbx-mcp.exe" : "dbx-mcp";
  const customPath = options.customPath?.trim();
  const candidates: Array<{ path: string; explicit: boolean }> = [];
  if (customPath) candidates.push({ path: expandHome(customPath, home), explicit: true });
  candidates.push({ path: join(home, ".dbx", "bin", binaryName), explicit: false });
  if (platform !== "win32") {
    candidates.push({ path: "/opt/homebrew/bin/dbx-mcp", explicit: false });
    candidates.push({ path: "/usr/local/bin/dbx-mcp", explicit: false });
  }
  for (const rawDir of (env.PATH ?? "").split(delimiter)) {
    const dir = rawDir.trim().replace(/^"|"$/gu, "");
    if (dir) candidates.push({ path: join(dir, binaryName), explicit: false });
  }

  const seen = new Set<string>();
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
    "dbx-mcp was not found. Install DBX Desktop or set the dbx-mcp path in the plugin settings.",
  );
}

function contentText(result: JsonRecord): string {
  const content = result.content;
  if (!Array.isArray(content)) return "";
  return content
    .map((item) => {
      const record = asRecord(item);
      return record && typeof record.text === "string" ? record.text : "";
    })
    .filter(Boolean)
    .join("\n");
}

function normalizeGroupPath(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((entry): entry is string => typeof entry === "string" && entry.length > 0);
  }
  if (typeof value === "string" && value.trim()) {
    return value
      .split("/")
      .map((part) => part.trim())
      .filter(Boolean);
  }
  return [];
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function optionalNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function parseConnectionsPayload(value: unknown): unknown[] {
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

export function normalizeConnectionRecord(raw: unknown): DbxConnection | null {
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
  };
}

/**
 * Long-lived stdio JSON-RPC client for the user's local dbx-mcp binary.
 *
 * The child is spawned without `detached`, so it shares the service process group and is
 * cleaned up with it. Unexpected exits reject in-flight requests and start a backoff window;
 * the next call waits out that window and starts a fresh process.
 */
export class DbxMcpClient {
  private readonly options: DbxMcpClientOptions;
  private readonly initializeTimeoutMs: number;
  private readonly requestTimeoutMs: number;
  private readonly closeGraceMs: number;
  private readonly restartBackoffBaseMs: number;
  private readonly restartBackoffMaxMs: number;
  private readonly clientInfo: { name: string; version: string };

  private child: ChildProcessWithoutNullStreams | null = null;
  private located: LocatedDbxMcp | null = null;
  private state: DbxMcpState = "not_started";
  private lastError: ServiceFailure | null = null;
  private closed = false;
  private startPromise: Promise<void> | null = null;
  private nextRestartAt = 0;
  private restartAttempt = 0;
  private nextId = 1;
  private stdoutBuffer = "";
  private lastStderr = "";
  private readonly pending = new Map<number, PendingRequest>();

  constructor(options: DbxMcpClientOptions = {}) {
    this.options = options;
    this.initializeTimeoutMs = options.initializeTimeoutMs ?? DEFAULT_INITIALIZE_TIMEOUT_MS;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.closeGraceMs = options.closeGraceMs ?? DEFAULT_CLOSE_GRACE_MS;
    this.restartBackoffBaseMs = options.restartBackoffBaseMs ?? DEFAULT_RESTART_BACKOFF_BASE_MS;
    this.restartBackoffMaxMs = options.restartBackoffMaxMs ?? DEFAULT_RESTART_BACKOFF_MAX_MS;
    this.clientInfo = options.clientInfo ?? { name: "vetta-dbx", version: SERVICE_VERSION };
    if (options.binary) this.located = options.binary;
  }

  getStatus(): DbxMcpStatus {
    return {
      state: this.state,
      path: this.located?.path ?? null,
      version: this.located?.version ?? null,
      lastError: this.lastError,
    };
  }

  /** Checks that dbx-mcp can be found without spawning the long-lived process. */
  async probe(): Promise<DbxMcpStatus> {
    if (this.closed) return this.getStatus();
    if (!this.located) {
      try {
        this.located = this.locate();
        if (this.state === "missing") this.state = "not_started";
        this.lastError = null;
      } catch (error) {
        const failure =
          error instanceof DbxError
            ? error
            : new DbxError("dbx_mcp_missing", sanitizeErrorMessage(messageOf(error)));
        this.state = "missing";
        this.lastError = failure.toFailure();
      }
    }
    return this.getStatus();
  }

  async listConnections(): Promise<DbxConnection[]> {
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
          // Some versions return human-readable text only; an empty list is the safe fallback.
        }
      }
    }
    return raw
      .map((entry) => normalizeConnectionRecord(entry))
      .filter((entry): entry is DbxConnection => entry !== null);
  }

  /** Runs one read-only statement. dbx-mcp itself rejects anything that could write. */
  async query(request: QueryRequest): Promise<StatementResult> {
    const result = await this.runSql("dbx_query", request, {
      max_rows: Math.min(MAX_ROWS, Math.max(1, Math.trunc(request.maxRows ?? MAX_ROWS))),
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
  async execute(request: ExecuteRequest): Promise<StatementResult[]> {
    const result = await this.runSql("dbx_execute_query", request, { max_rows: MAX_ROWS }, "write_outcome_unknown");
    const statements = toStatements(result.structuredContent);
    if (statements.length === 0) {
      throw new DbxError("write_outcome_unknown", "dbx-mcp answered without a readable result.");
    }
    return statements;
  }

  async explain(request: ExplainRequest): Promise<ExplainResponse> {
    return toPlan((await this.runSql("dbx_explain_query", request)).structuredContent);
  }

  async listDatabases(connectionId: string): Promise<string[]> {
    const result = await this.readTool("dbx_list_databases", { connection_id: connectionId });
    const databases = asRecord(result.structuredContent)?.databases;
    return Array.isArray(databases) ? databases.filter((name): name is string => typeof name === "string") : [];
  }

  async listTables(connectionId: string, scope: SchemaScope): Promise<TableSummary[]> {
    const result = await this.readTool("dbx_list_tables", { connection_id: connectionId, ...scope });
    return toTables(result.structuredContent);
  }

  async describeTables(connectionId: string, scope: SchemaScope, tables: string[]): Promise<TableDetail[]> {
    const result = await this.readTool("dbx_get_schema_context", {
      connection_id: connectionId,
      ...scope,
      tables,
      max_tables: tables.length,
    });
    return toTableDetails(result.structuredContent);
  }

  async searchSchema(connectionId: string, scope: SchemaScope, keyword: string): Promise<SchemaMatch[]> {
    const result = await this.readTool("dbx_search_schema", { connection_id: connectionId, ...scope, keyword, limit: 100 });
    return toMatches(result.structuredContent);
  }

  /** Ends the child process and rejects in-flight requests. The client cannot be reused afterwards. */
  async close(): Promise<void> {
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
      // The child may already be gone.
    }
    await new Promise<void>((resolve) => {
      let done = false;
      let forceTimer: ReturnType<typeof setTimeout> | undefined;
      let giveUpTimer: ReturnType<typeof setTimeout> | undefined;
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
          // Already gone.
        }
      }, this.closeGraceMs);
      giveUpTimer = setTimeout(finish, this.closeGraceMs + 500);
    });
  }

  private async readTool(name: string, args: Record<string, unknown>): Promise<JsonRecord> {
    await this.ensureReady();
    return this.callTool(name, args, this.requestTimeoutMs, "query_failed");
  }

  private async runSql(
    tool: string,
    request: ExecuteRequest,
    extra: Record<string, unknown> = {},
    transportFailure: DbxErrorCode = "query_failed",
  ): Promise<JsonRecord> {
    const args: Record<string, unknown> = { connection_id: request.connectionId, sql: request.sql, ...extra };
    if (request.database !== undefined) args.database = request.database;
    if (request.timeoutSec !== undefined) args.timeout_secs = request.timeoutSec;
    await this.ensureReady();
    // Leave DBX time to report its own timeout before giving up on the answer.
    const timeoutMs = Math.max(this.requestTimeoutMs, request.timeoutSec === undefined ? 0 : request.timeoutSec * 1_000 + 10_000);
    return this.callTool(tool, args, timeoutMs, "query_failed", transportFailure);
  }

  private locate(): LocatedDbxMcp {
    if (this.options.locate) return this.options.locate(this.options.customPath ?? null);
    return locateDbxMcp({
      customPath: this.options.customPath ?? null,
      env: this.options.env ? { ...process.env, ...this.options.env } : process.env,
    });
  }

  /** Drops a cached binary so the next start searches again after a move, upgrade or failed launch. */
  private forgetLocated(): void {
    if (!this.options.binary) this.located = null;
  }

  private scheduleBackoff(): void {
    const now = Date.now();
    if (this.nextRestartAt > now) return;
    const delay = Math.min(this.restartBackoffMaxMs, this.restartBackoffBaseMs * 2 ** this.restartAttempt);
    this.restartAttempt += 1;
    this.nextRestartAt = now + delay;
  }

  private async ensureReady(): Promise<void> {
    if (this.closed) throw new DbxError("dbx_mcp_failed", "The dbx-mcp client is closed.");
    if (this.child && this.state === "ready") return;
    if (this.startPromise) return this.startPromise;
    this.startPromise = this.startProcess().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  private async startProcess(): Promise<void> {
    if (this.closed) throw new DbxError("dbx_mcp_failed", "The dbx-mcp client is closed.");
    const waitMs = this.nextRestartAt - Date.now();
    if (waitMs > 0) await sleep(waitMs);
    if (this.closed) throw new DbxError("dbx_mcp_failed", "The dbx-mcp client is closed.");

    let located = this.located;
    if (!located) {
      try {
        located = this.locate();
      } catch (error) {
        const failure =
          error instanceof DbxError
            ? error
            : new DbxError("dbx_mcp_missing", sanitizeErrorMessage(messageOf(error)));
        this.state = "missing";
        this.lastError = failure.toFailure();
        throw failure;
      }
      this.located = located;
    }

    const args = this.options.args ?? ["--stdio"];
    const env: NodeJS.ProcessEnv = { ...process.env, ...this.options.env };
    for (const [key, value] of Object.entries(env)) if (value === undefined) delete env[key];

    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(located.path, args, {
        stdio: ["pipe", "pipe", "pipe"],
        env,
        detached: false,
        windowsHide: true,
      }) as ChildProcessWithoutNullStreams;
    } catch (error) {
      const failure = new DbxError(
        "dbx_mcp_failed",
        `Could not start dbx-mcp: ${sanitizeErrorMessage(messageOf(error))}`,
        { cause: error },
      );
      this.state = "error";
      this.lastError = failure.toFailure();
      this.forgetLocated();
      this.scheduleBackoff();
      throw failure;
    }

    if (this.closed) {
      try {
        child.kill("SIGKILL");
      } catch {
        // Already gone.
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
          clientInfo: this.clientInfo,
        },
        this.initializeTimeoutMs,
        "dbx_mcp_failed",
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
      const failure =
        error instanceof DbxError
          ? error
          : new DbxError(
              "dbx_mcp_failed",
              `Could not initialize dbx-mcp: ${sanitizeErrorMessage(messageOf(error))}`,
              { cause: error },
            );
      if (this.child === child) {
        this.child = null;
        try {
          child.kill("SIGTERM");
        } catch {
          // Already gone.
        }
      }
      this.rejectAllPending(failure);
      if (this.closed) {
        this.state = "closed";
        throw failure;
      }
      this.state = "error";
      this.lastError = failure.toFailure();
      this.forgetLocated();
      this.scheduleBackoff();
      throw failure;
    }
  }

  private attachChild(child: ChildProcessWithoutNullStreams): void {
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdin.on("error", () => {
      // The exit handler reports the failure to pending callers.
    });
    child.stdout.on("data", (chunk: string) => {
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
    child.stderr.on("data", (chunk: string) => {
      if (this.child !== child) return;
      this.lastStderr = `${this.lastStderr}${chunk}`.slice(-2_000);
    });
    child.on("error", (error) => {
      if (this.child !== child) return;
      this.child = null;
      this.state = "error";
      const failure = new DbxError(
        "dbx_mcp_failed",
        `dbx-mcp could not run: ${sanitizeErrorMessage(messageOf(error))}`,
        { cause: error },
      );
      this.lastError = failure.toFailure();
      this.rejectAllPending(failure);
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
      const failure = new DbxError(
        "dbx_mcp_failed",
        `dbx-mcp exited unexpectedly (${status}).${detail ? ` ${sanitizeErrorMessage(detail)}` : ""}`,
      );
      this.lastError = failure.toFailure();
      this.rejectAllPending(failure);
      this.forgetLocated();
      if (!this.closed) this.scheduleBackoff();
    });
  }

  private handleStdoutLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let message: unknown;
    try {
      message = JSON.parse(trimmed);
    } catch {
      return;
    }
    const record = asRecord(message);
    if (!record) return;
    const rawId = record.id;
    const method = optionalString(record.method);
    if (rawId !== undefined && rawId !== null && method) {
      // Server-initiated request: answer so dbx-mcp does not wait forever.
      this.writeRaw({ jsonrpc: "2.0", id: rawId, error: { code: -32601, message: "Method not implemented" } });
      return;
    }
    if (rawId === undefined || rawId === null) return;
    const id = Number(rawId);
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    clearTimeout(pending.timer);
    const errorRecord = asRecord(record.error);
    if (errorRecord) {
      const reason = optionalString(errorRecord.message) ?? "dbx-mcp reported an error";
      pending.reject(new DbxError(pending.failureCode, sanitizeErrorMessage(reason)));
      return;
    }
    pending.resolve(record.result);
  }

  private sendRequestRaw(
    method: string,
    params: unknown,
    timeoutMs: number,
    failureCode: DbxErrorCode,
  ): Promise<unknown> {
    const child = this.child;
    if (!child) return Promise.reject(new DbxError(failureCode, "dbx-mcp is not running."));
    const id = this.nextId++;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        reject(new DbxError(failureCode, `dbx-mcp did not answer ${method} in time.`));
      }, timeoutMs);
      this.pending.set(id, { method, failureCode, resolve, reject, timer });
      const line = `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`;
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

  private sendNotification(method: string, params?: unknown): void {
    this.writeRaw({ jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) });
  }

  private writeRaw(message: unknown): void {
    const child = this.child;
    if (!child) return;
    try {
      child.stdin.write(`${JSON.stringify(message)}\n`);
    } catch {
      // Exit handler handles a dead pipe.
    }
  }

  private async callTool(
    name: string,
    args: Record<string, unknown>,
    timeoutMs: number,
    failureCode: DbxErrorCode,
    transportFailure: DbxErrorCode = failureCode,
  ): Promise<JsonRecord> {
    let raw: unknown;
    try {
      raw = await this.sendRequestRaw("tools/call", { name, arguments: args }, timeoutMs, failureCode);
    } catch (error) {
      // The request may already have reached the database when the process dies or stops answering.
      if (transportFailure === failureCode) throw error;
      throw new DbxError(transportFailure, sanitizeErrorMessage(messageOf(error)), { cause: error });
    }
    const result = asRecord(raw);
    if (!result) throw new DbxError(transportFailure, `dbx-mcp returned an invalid response for ${name}.`);
    const isError = result.isError === true || result.is_error === true;
    if (isError) throw mapDbxToolError(contentText(result), failureCode, name);
    return result;
  }

  private rejectAllPending(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
}
