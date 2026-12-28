import { describe, expect, it, vi } from "vitest";
import type { PluginContext } from "@vetta-org/plugin-sdk";
import { ObservatoryStore } from "../domain/observatory-store";

describe("ObservatoryStore persistence", () => {
  it("does not wipe persisted state when recordKnownProject runs before initial load completes", async () => {
    const persistedState = {
      schemaVersion: 1,
      activeBrandId: "brand-1",
      activeSiteId: "site-1",
      brands: [
        {
          id: "brand-1",
          name: "Acme",
          aliases: ["acme.dev"],
          sameAs: [],
          defaultLocale: "en",
          competitors: [],
          prompts: [],
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      sites: [
        {
          id: "site-1",
          brandId: "brand-1",
          name: "Acme Main",
          primaryUrl: "https://acme.dev",
          domain: "acme.dev",
          locales: ["en"],
          defaultLocale: "en",
          connections: {},
          trackedUrls: ["https://acme.dev"],
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      knownProjects: [] as Array<{ path: string; name: string; lastSeenAt: string }>,
      auditRuns: {},
      snapshots: {},
      pushLedger: [],
      geoProbes: {},
      cliStatuses: [],
      repoReports: {},
      dismissedAlertIds: [],
      entities: [],
    };
    let stored = JSON.stringify(persistedState);
    let resolveRead!: (value: string | null) => void;
    const readPromise = new Promise<string | null>((resolve) => {
      resolveRead = resolve;
    });

    const ctx = {
      permissions: { has: () => true, require: () => undefined },
      storage: {
        readFile: vi.fn(() => readPromise),
        writeFile: vi.fn(async (_p: string, data: string) => {
          stored = data;
          return { revision: "1", changedPaths: ["observatory-state.json"] };
        }),
      },
      ui: { notify: vi.fn() },
      i18n: { locale: "zh", t: (k: string) => k, onChange: () => ({ dispose: () => undefined }) },
    } as unknown as PluginContext;

    const store = new ObservatoryStore(ctx);
    // Mirrors activate(): start loading persisted state, then a conversation/project event fires immediately.
    const load = store.ensureLoaded();
    const record = store.recordKnownProject("/Users/me/project");
    resolveRead(JSON.stringify(persistedState));
    await Promise.all([load, record]);

    const state = store.getState();
    expect(state.sites).toHaveLength(1);
    expect(state.brands).toHaveLength(1);
    expect(state.knownProjects.some((p) => p.path === "/Users/me/project")).toBe(true);

    const onDisk = JSON.parse(stored) as typeof persistedState;
    expect(onDisk.sites).toHaveLength(1);
    expect(onDisk.brands).toHaveLength(1);
    expect(onDisk.knownProjects.some((p) => p.path === "/Users/me/project")).toBe(true);
  });
});
