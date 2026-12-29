import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_SETTINGS,
  MAX_RETENTION_DAYS,
  MAX_SAMPLE_INTERVAL_SEC,
  MIN_RETENTION_DAYS,
  MIN_SAMPLE_INTERVAL_SEC,
  type ConnectionEnvironment,
  type ConnectionSettings,
  type ObservatorySettings,
  type SettingsUpdate,
} from "./contract";
import { ServiceFailureError } from "./service-error";

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function clampInteger(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function sanitizeConnectionEntry(value: unknown): ConnectionSettings | null {
  if (!isRecord(value)) return null;
  const enabled = value.enabled === true;
  const environment: ConnectionEnvironment =
    value.environment === "production" || value.environment === "development"
      ? value.environment
      : "development";
  return { enabled, environment };
}

/** Read-time validation: corrupt fields fall back to defaults and numbers are clamped. */
export function sanitizeSettings(raw: unknown): ObservatorySettings {
  if (!isRecord(raw)) return clone(DEFAULT_SETTINGS);
  const connections: Record<string, ConnectionSettings> = {};
  if (isRecord(raw.connections)) {
    for (const [id, entry] of Object.entries(raw.connections)) {
      if (!id.trim()) continue;
      const clean = sanitizeConnectionEntry(entry);
      if (clean) connections[id] = clean;
    }
  }
  const dbxMcpPath =
    typeof raw.dbxMcpPath === "string" && raw.dbxMcpPath.trim() ? raw.dbxMcpPath.trim() : null;
  return {
    sampleIntervalSec: clampInteger(
      raw.sampleIntervalSec,
      MIN_SAMPLE_INTERVAL_SEC,
      MAX_SAMPLE_INTERVAL_SEC,
      DEFAULT_SETTINGS.sampleIntervalSec,
    ),
    retentionDays: clampInteger(
      raw.retentionDays,
      MIN_RETENTION_DAYS,
      MAX_RETENTION_DAYS,
      DEFAULT_SETTINGS.retentionDays,
    ),
    connections,
    dbxMcpPath,
  };
}

export interface KnownConnection {
  supported: boolean;
}

const UPDATE_KEYS = new Set(["sampleIntervalSec", "retentionDays", "connections", "dbxMcpPath"]);
const CONNECTION_PATCH_KEYS = new Set(["enabled", "environment"]);

/** Update-time validation: rejects out-of-range values, unknown fields and unsupported connections. */
export function validateSettingsUpdate(
  raw: unknown,
  knownConnections: ReadonlyMap<string, KnownConnection>,
): SettingsUpdate {
  if (!isRecord(raw)) throw new ServiceFailureError("invalid_request", "Settings update must be an object.");
  for (const key of Object.keys(raw)) {
    if (!UPDATE_KEYS.has(key)) throw new ServiceFailureError("invalid_request", `Unknown settings field: ${key}`);
  }
  const update: SettingsUpdate = {};
  if ("sampleIntervalSec" in raw) {
    const value = raw.sampleIntervalSec;
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < MIN_SAMPLE_INTERVAL_SEC ||
      value > MAX_SAMPLE_INTERVAL_SEC
    ) {
      throw new ServiceFailureError(
        "invalid_request",
        `sampleIntervalSec must be an integer between ${MIN_SAMPLE_INTERVAL_SEC} and ${MAX_SAMPLE_INTERVAL_SEC}.`,
      );
    }
    update.sampleIntervalSec = value;
  }
  if ("retentionDays" in raw) {
    const value = raw.retentionDays;
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < MIN_RETENTION_DAYS ||
      value > MAX_RETENTION_DAYS
    ) {
      throw new ServiceFailureError(
        "invalid_request",
        `retentionDays must be an integer between ${MIN_RETENTION_DAYS} and ${MAX_RETENTION_DAYS}.`,
      );
    }
    update.retentionDays = value;
  }
  if ("dbxMcpPath" in raw) {
    const value = raw.dbxMcpPath;
    if (value !== null && typeof value !== "string") {
      throw new ServiceFailureError("invalid_request", "dbxMcpPath must be a string or null.");
    }
    if (typeof value === "string" && value.length > 4_096) {
      throw new ServiceFailureError("invalid_request", "dbxMcpPath is too long.");
    }
    update.dbxMcpPath = typeof value === "string" && value.trim() ? value.trim() : null;
  }
  if ("connections" in raw) {
    const value = raw.connections;
    if (!isRecord(value)) throw new ServiceFailureError("invalid_request", "connections must be an object.");
    const connections: NonNullable<SettingsUpdate["connections"]> = {};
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
      const clean: NonNullable<SettingsUpdate["connections"]>[string] = {};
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

export function mergeSettings(current: ObservatorySettings, update: SettingsUpdate): ObservatorySettings {
  const connections: Record<string, ConnectionSettings> = clone(current.connections);
  if (update.connections) {
    for (const [id, patch] of Object.entries(update.connections)) {
      const existing = connections[id] ?? { enabled: false, environment: "development" };
      connections[id] = {
        enabled: patch.enabled ?? existing.enabled,
        environment: patch.environment ?? existing.environment,
      };
    }
  }
  return {
    sampleIntervalSec: update.sampleIntervalSec ?? current.sampleIntervalSec,
    retentionDays: update.retentionDays ?? current.retentionDays,
    connections,
    dbxMcpPath: update.dbxMcpPath !== undefined ? update.dbxMcpPath : current.dbxMcpPath,
  };
}

export class SettingsStore {
  private settings: ObservatorySettings;
  private readonly path: string;
  private readonly dataDir: string;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.path = join(dataDir, "settings.json");
    this.settings = this.load();
  }

  get(): ObservatorySettings {
    return clone(this.settings);
  }

  update(update: SettingsUpdate): ObservatorySettings {
    this.settings = mergeSettings(this.settings, update);
    this.save(this.settings);
    return this.get();
  }

  private load(): ObservatorySettings {
    if (!existsSync(this.path)) return clone(DEFAULT_SETTINGS);
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.path, "utf8"));
      if (!isRecord(parsed)) throw new Error("settings root is not an object");
      return sanitizeSettings(parsed);
    } catch {
      // Keep the damaged file for inspection, then start from safe defaults (all connections off).
      try {
        copyFileSync(this.path, `${this.path}.corrupt-${Date.now()}`);
      } catch {
        // Backing up is best effort; recovery still proceeds.
      }
      const defaults = clone(DEFAULT_SETTINGS);
      try {
        this.save(defaults);
      } catch {
        // The service must still start even if the data directory is unwritable.
      }
      return defaults;
    }
  }

  private save(settings: ObservatorySettings): void {
    mkdirSync(this.dataDir, { recursive: true });
    const tempPath = `${this.path}.${process.pid}.${Date.now()}.tmp`;
    try {
      writeFileSync(tempPath, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
      renameSync(tempPath, this.path);
    } catch (error) {
      try {
        unlinkSync(tempPath);
      } catch {
        // Temp file may not exist.
      }
      throw error;
    }
  }
}
