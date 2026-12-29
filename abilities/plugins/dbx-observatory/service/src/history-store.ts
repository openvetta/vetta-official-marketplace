import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { MetricValues } from "./contract";

export type HistorySampleScope = "core" | "capacity" | "replication";

export interface HistorySample {
  timestamp: number;
  /** Expected cadence for this kind of sample at the time it was taken. */
  intervalSec: number;
  /** Core samples by default; capacity and replication probes record their own scope. */
  scope?: HistorySampleScope;
  values: MetricValues;
}

export interface LatestSnapshot<T> {
  savedAt: number;
  value: T;
}

const DAY_MS = 86_400_000;

/** Stable, path-safe file key; external connection ids never become path segments. */
export function safeFileKey(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

function dayKey(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

function dayKeyToMs(day: string): number | null {
  const parsed = Date.parse(`${day}T00:00:00.000Z`);
  return Number.isFinite(parsed) ? parsed : null;
}

function isHistorySample(value: unknown): value is HistorySample {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (typeof record.timestamp !== "number" || !Number.isFinite(record.timestamp)) return false;
  if (typeof record.intervalSec !== "number" || !Number.isFinite(record.intervalSec) || record.intervalSec <= 0) {
    return false;
  }
  if (
    record.scope !== undefined &&
    record.scope !== "core" &&
    record.scope !== "capacity" &&
    record.scope !== "replication"
  ) {
    return false;
  }
  return record.values !== null && typeof record.values === "object" && !Array.isArray(record.values);
}

export class HistoryStore {
  private readonly historyRoot: string;
  private readonly latestRoot: string;

  constructor(private readonly dataDir: string) {
    this.historyRoot = join(dataDir, "history");
    this.latestRoot = join(dataDir, "latest");
  }

  appendSample(connectionId: string, sample: HistorySample): void {
    const dir = join(this.historyRoot, safeFileKey(connectionId));
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${dayKey(sample.timestamp)}.jsonl`);
    appendFileSync(path, `${JSON.stringify(sample)}\n`, "utf8");
  }

  /** Reads samples in [from, to). Malformed or half-written trailing lines are skipped. */
  readSamples(connectionId: string, from: number, to: number): HistorySample[] {
    if (to <= from) return [];
    const dir = join(this.historyRoot, safeFileKey(connectionId));
    if (!existsSync(dir)) return [];
    const samples: HistorySample[] = [];
    let cursor = Date.parse(`${dayKey(from)}T00:00:00.000Z`);
    while (cursor < to) {
      const path = join(dir, `${dayKey(cursor)}.jsonl`);
      if (existsSync(path)) {
        const text = readFileSync(path, "utf8");
        for (const line of text.split("\n")) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const parsed: unknown = JSON.parse(trimmed);
            if (!isHistorySample(parsed)) continue;
            if (parsed.timestamp >= from && parsed.timestamp < to) samples.push(parsed);
          } catch {
            // A half-written final line (or any corrupt line) is skipped.
          }
        }
      }
      cursor += DAY_MS;
    }
    samples.sort((left, right) => left.timestamp - right.timestamp);
    return samples;
  }

  cleanup(retentionDays: number, now: number): string[] {
    if (!existsSync(this.historyRoot)) return [];
    const cutoff = now - Math.max(1, retentionDays) * DAY_MS;
    const removed: string[] = [];
    for (const entry of readdirSync(this.historyRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = join(this.historyRoot, entry.name);
      let remaining = 0;
      for (const file of readdirSync(dir)) {
        if (!/^\d{4}-\d{2}-\d{2}\.jsonl$/u.test(file)) {
          remaining += 1;
          continue;
        }
        const day = file.slice(0, 10);
        const dayMs = dayKeyToMs(day);
        if (dayMs !== null && dayMs < dayCutoff(cutoff)) {
          rmSync(join(dir, file), { force: true });
          removed.push(file);
        } else {
          remaining += 1;
        }
      }
      if (remaining === 0) rmSync(dir, { recursive: true, force: true });
    }
    return removed;
  }

  writeLatest<T>(key: string, value: T, savedAt: number): void {
    mkdirSync(this.latestRoot, { recursive: true });
    const path = join(this.latestRoot, `${safeFileKey(key)}.json`);
    const tempPath = `${path}.${process.pid}.${Date.now()}.tmp`;
    const snapshot: LatestSnapshot<T> = { savedAt, value };
    try {
      writeFileSync(tempPath, JSON.stringify(snapshot), "utf8");
      renameSync(tempPath, path);
    } catch (error) {
      try {
        unlinkSync(tempPath);
      } catch {
        // Temp file may not exist.
      }
      throw error;
    }
  }

  readLatest<T>(key: string): LatestSnapshot<T> | null {
    const path = join(this.latestRoot, `${safeFileKey(key)}.json`);
    if (!existsSync(path)) return null;
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<LatestSnapshot<T>>;
      if (typeof parsed.savedAt !== "number" || !Number.isFinite(parsed.savedAt)) return null;
      if (!("value" in parsed)) return null;
      return { savedAt: parsed.savedAt, value: parsed.value as T };
    } catch {
      return null;
    }
  }
}

function dayCutoff(cutoffMs: number): number {
  return Date.parse(`${dayKey(cutoffMs)}T00:00:00.000Z`);
}
