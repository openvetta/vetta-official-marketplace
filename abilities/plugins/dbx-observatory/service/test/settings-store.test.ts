import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../src/contract";
import { SettingsStore, mergeSettings, sanitizeSettings, validateSettingsUpdate } from "../src/settings-store";
import { ServiceFailureError } from "../src/service-error";

const dirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "dbx-settings-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
});

describe("settings store", () => {
  it("starts from defaults and writes atomically without leaving temp files", async () => {
    const dir = await tempDir();
    const store = new SettingsStore(dir);
    expect(store.get()).toEqual(DEFAULT_SETTINGS);

    const known = new Map([["fixture-pg", { supported: true }]]);
    const update = validateSettingsUpdate(
      { sampleIntervalSec: 600, connections: { "fixture-pg": { enabled: true, environment: "production" } } },
      known,
    );
    const next = store.update(update);
    expect(next.sampleIntervalSec).toBe(600);
    expect(next.connections["fixture-pg"]).toEqual({ enabled: true, environment: "production" });
    const files = await readdir(dir);
    expect(files).toContain("settings.json");
    expect(files.some((file) => file.endsWith(".tmp"))).toBe(false);
    const saved = JSON.parse(await readFile(join(dir, "settings.json"), "utf8"));
    expect(saved.connections["fixture-pg"].enabled).toBe(true);
  });

  it("merges updates partially by connection id", () => {
    const current = {
      sampleIntervalSec: 300,
      retentionDays: 7,
      connections: {
        a: { enabled: true, environment: "production" as const },
        b: { enabled: true, environment: "development" as const },
      },
      dbxMcpPath: "/old/dbx-mcp",
    };
    const merged = mergeSettings(current, {
      connections: {
        a: { enabled: false },
        c: { enabled: true, environment: "production" },
      },
    });
    expect(merged.sampleIntervalSec).toBe(300);
    expect(merged.connections.a).toEqual({ enabled: false, environment: "production" });
    expect(merged.connections.b).toEqual({ enabled: true, environment: "development" });
    expect(merged.connections.c).toEqual({ enabled: true, environment: "production" });
    expect(merged.dbxMcpPath).toBe("/old/dbx-mcp");
  });

  it("rejects out-of-range values, unknown fields and unsupported connections", () => {
    const known = new Map([
      ["pg", { supported: true }],
      ["redis", { supported: false }],
    ]);
    const expectCode = (input: unknown, code: string) => {
      try {
        validateSettingsUpdate(input, known);
        throw new Error("expected validation to fail");
      } catch (error) {
        expect(error).toBeInstanceOf(ServiceFailureError);
        expect((error as ServiceFailureError).code).toBe(code);
      }
    };
    expectCode({ sampleIntervalSec: 59 }, "invalid_request");
    expectCode({ sampleIntervalSec: 3601 }, "invalid_request");
    expectCode({ sampleIntervalSec: 300.5 }, "invalid_request");
    expectCode({ retentionDays: 0 }, "invalid_request");
    expectCode({ retentionDays: 366 }, "invalid_request");
    expectCode({ unknownField: true }, "invalid_request");
    expectCode({ connections: { missing: { enabled: true } } }, "invalid_request");
    expectCode({ connections: { redis: { enabled: true } } }, "unsupported_engine");
    expectCode({ connections: { pg: { environment: "staging" } } }, "invalid_request");
    expectCode({ dbxMcpPath: 123 }, "invalid_request");
  });

  it("clamps bad values when reading an existing file", async () => {
    const dir = await tempDir();
    await writeFile(
      join(dir, "settings.json"),
      JSON.stringify({
        sampleIntervalSec: 1,
        retentionDays: 9999,
        connections: {
          good: { enabled: true, environment: "production" },
          bad: { enabled: "yes", environment: "staging" },
          empty: null,
        },
        dbxMcpPath: "  /custom/dbx-mcp  ",
      }),
    );
    const store = new SettingsStore(dir);
    const loaded = store.get();
    expect(loaded.sampleIntervalSec).toBe(60);
    expect(loaded.retentionDays).toBe(365);
    expect(loaded.connections.good).toEqual({ enabled: true, environment: "production" });
    expect(loaded.connections.bad).toEqual({ enabled: false, environment: "development" });
    expect(loaded.connections.empty).toBeUndefined();
    expect(loaded.dbxMcpPath).toBe("/custom/dbx-mcp");
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
  });

  it("backs up a corrupt file and recovers defaults with every connection off", async () => {
    const dir = await tempDir();
    await writeFile(join(dir, "settings.json"), "{broken json");
    const store = new SettingsStore(dir);
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
    expect(store.get().connections).toEqual({});
    const files = await readdir(dir);
    expect(files.some((file) => file.startsWith("settings.json.corrupt-"))).toBe(true);
    const recovered = JSON.parse(await readFile(join(dir, "settings.json"), "utf8"));
    expect(recovered.connections).toEqual({});
  });
});
