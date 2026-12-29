import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { emptyMetricValues } from "../src/contract";
import { HistoryStore, safeFileKey } from "../src/history-store";

const dirs: string[] = [];
async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "dbx-history-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
});

function sample(timestamp: number, intervalSec = 300, qps: number | null = 10) {
  return {
    timestamp,
    intervalSec,
    values: { ...emptyMetricValues(), qps },
  };
}

describe("history store", () => {
  it("hashes connection ids into safe paths and round-trips samples", async () => {
    const dir = await tempDir();
    const store = new HistoryStore(dir);
    const id = "../../outside/connection";
    const now = Date.parse("2026-01-10T12:00:00.000Z");
    store.appendSample(id, sample(now));
    expect(await readdir(join(dir, "history"))).toEqual([safeFileKey(id)]);
    expect(safeFileKey(id)).not.toContain("..");
    const read = store.readSamples(id, now - 1, now + 1);
    expect(read).toHaveLength(1);
    expect(read[0]?.values.qps).toBe(10);
    expect(read[0]?.intervalSec).toBe(300);
  });

  it("skips a half-written last line and malformed lines", async () => {
    const dir = await tempDir();
    const store = new HistoryStore(dir);
    const id = "fixture-pg";
    const now = Date.parse("2026-01-10T12:00:00.000Z");
    store.appendSample(id, sample(now));
    const file = join(dir, "history", safeFileKey(id), "2026-01-10.jsonl");
    const { appendFile } = await import("node:fs/promises");
    await appendFile(file, '{"timestamp":');
    await appendFile(file, "\nnot-json\n");
    const read = store.readSamples(id, now - 1, now + 1);
    expect(read).toHaveLength(1);
    expect(read[0]?.timestamp).toBe(now);
  });

  it("removes files older than the retention window", async () => {
    const dir = await tempDir();
    const store = new HistoryStore(dir);
    const id = "fixture-pg";
    const now = Date.parse("2026-01-10T12:00:00.000Z");
    const day = 86_400_000;
    store.appendSample(id, sample(now - 4 * day));
    store.appendSample(id, sample(now - 2 * day));
    store.appendSample(id, sample(now));
    const removed = store.cleanup(2, now);
    expect(removed).toHaveLength(1);
    const remaining = store.readSamples(id, now - 10 * day, now + 1);
    expect(remaining).toHaveLength(2);
  });

  it("keeps latest snapshots across store instances", async () => {
    const dir = await tempDir();
    const first = new HistoryStore(dir);
    first.writeLatest("slow-queries:fixture-pg", { capturedAt: 123, entries: [] }, 456);
    const second = new HistoryStore(dir);
    expect(second.readLatest<{ capturedAt: number; entries: unknown[] }>("slow-queries:fixture-pg")).toEqual({
      savedAt: 456,
      value: { capturedAt: 123, entries: [] },
    });
    expect(second.readLatest("missing")).toBeNull();
  });
});
