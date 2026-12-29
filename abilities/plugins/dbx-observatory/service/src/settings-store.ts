import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_SETTINGS, type DbxSettings, type SettingsUpdate } from "./contract";
import { DbxError } from "./service-error";

const MAX_PATH_CHARS = 4_096;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readPath(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function readIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id): id is string => typeof id === "string" && id.trim() !== ""))];
}

/** Rejects unknown fields and wrong types so a typo never silently changes what runs without asking. */
export function validateSettingsUpdate(raw: unknown): SettingsUpdate {
  if (!isRecord(raw)) throw new DbxError("invalid_request", "Settings must be an object.");
  const update: SettingsUpdate = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === "dbxMcpPath") {
      if (value !== null && (typeof value !== "string" || value.length > MAX_PATH_CHARS)) {
        throw new DbxError("invalid_request", "dbxMcpPath must be a path or null.");
      }
      update.dbxMcpPath = readPath(value);
    } else if (key === "autoRunConnectionIds") {
      if (!Array.isArray(value) || value.some((id) => typeof id !== "string" || !id.trim())) {
        throw new DbxError("invalid_request", "autoRunConnectionIds must be a list of connection ids.");
      }
      update.autoRunConnectionIds = readIds(value);
    } else {
      throw new DbxError("invalid_request", `Unknown settings field: ${key}`);
    }
  }
  return update;
}

export class SettingsStore {
  private settings: DbxSettings;
  private readonly path: string;

  constructor(private readonly dataDir: string) {
    this.path = join(dataDir, "settings.json");
    this.settings = this.load();
  }

  get(): DbxSettings {
    return structuredClone(this.settings);
  }

  update(update: SettingsUpdate): DbxSettings {
    const next = { ...this.settings, ...update };
    mkdirSync(this.dataDir, { recursive: true });
    const temp = `${this.path}.${process.pid}.tmp`;
    try {
      writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, "utf8");
      renameSync(temp, this.path);
    } finally {
      rmSync(temp, { force: true });
    }
    this.settings = next;
    return this.get();
  }

  /** Version 0.1 files only contribute dbxMcpPath; a damaged file means every write asks first. */
  private load(): DbxSettings {
    try {
      const raw: unknown = JSON.parse(readFileSync(this.path, "utf8"));
      if (!isRecord(raw)) return structuredClone(DEFAULT_SETTINGS);
      return { dbxMcpPath: readPath(raw.dbxMcpPath), autoRunConnectionIds: readIds(raw.autoRunConnectionIds) };
    } catch {
      return structuredClone(DEFAULT_SETTINGS);
    }
  }
}
