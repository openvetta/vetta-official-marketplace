import { afterEach, describe, expect, it, vi } from "vitest";
import plugin from "../index";
import { ConsoleDeck } from "../console-deck";
import { SettingsStore } from "../domain/console-settings";
import type { TextStorage } from "../domain/serial-file";
import { switchEngine } from "../features/workspace/services/engine-switch";
import { container } from "./fake-docker";
import { createHost, zh, type Host } from "./host-double";

type Cleanup = () => void;

const hosts: Host[] = [];
const decks: ConsoleDeck[] = [];
const cleanups: Cleanup[] = [];

/** The host double models the page, not the plugin entry; fill in the slots it does not know. */
const installEntryStubs = (host: Host): void => {
  const ui = host.context.ui as unknown as Record<string, unknown>;
  ui.registerWorkspaceView ??= () => {};
  ui.registerActivityTab ??= () => {};
  ui.registerCardRenderer ??= () => {};
};

/** Activate the real entry, exactly as the host does, and return its cleanup. */
const activatePlugin = (host: Host): Cleanup => {
  installEntryStubs(host);
  hosts.push(host);
  const result = plugin.activate(host.context);
  if (typeof result !== "function") throw new Error("The entry must return a cleanup function");
  let done = false;
  const once = (): void => {
    if (done) return;
    done = true;
    void result();
  };
  cleanups.push(once);
  return once;
};

const deferred = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
};

/** Hold the first read of one storage file, so a test can look at the plugin before it is ready. */
const holdRead = (host: Host, path: string): { release: () => void; started: () => boolean } => {
  const storage = host.context.storage as unknown as { readFile: (file: string, encoding: string) => Promise<string | null> };
  const read = storage.readFile.bind(storage);
  const release = deferred();
  let held = false;
  storage.readFile = async (file, encoding) => {
    if (file === path && !held) {
      held = true;
      await release.promise;
    }
    return read(file, encoding);
  };
  return { release: () => release.resolve(), started: () => held };
};

const timeout = (ms: number): Promise<never> => new Promise((_, reject) => {
  setTimeout(() => reject(new Error(`No answer after ${ms} ms`)), ms);
});

/** Resolves after `ms`, so a race can prove that something else has not answered yet. */
const pause = async (ms: number): Promise<"waiting"> => {
  await new Promise((done) => setTimeout(done, ms));
  return "waiting";
};

/** A settings store over one in-memory settings.json, recording writes and unreadable notices. */
const settingsFrom = async (raw: unknown) => {
  const files = new Map<string, string>([["settings.json", typeof raw === "string" ? raw : JSON.stringify(raw)]]);
  const writes: string[] = [];
  const storage = {
    readFile: async (path: string) => files.get(path) ?? null,
    writeFile: async (path: string, data: string) => {
      writes.push(path);
      files.set(path, data);
      return { revision: "1", changedPaths: [path] };
    }
  } as unknown as TextStorage;
  const unreadable = vi.fn();
  const store = new SettingsStore(storage, vi.fn(), unreadable);
  await store.load();
  return { store, unreadable, writes, files };
};

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  for (const deck of decks.splice(0)) deck.dispose();
  for (const host of hosts.splice(0)) host.deck.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("plugin activation", () => {
  it("waits for the saved rules before judging a tool call", async () => {
    const host = createHost([container("db", { project: "shop" })], {
      storage: { "settings.json": { autonomy: "confirm", protectedContainers: ["db"] } }
    });
    const settings = holdRead(host, "settings.json");
    activatePlugin(host);

    const call = host.callTool<{ ok: boolean; status?: string; refusal?: string }>("docker_operate", {
      kind: "container", action: "restart", container: "db", reason: "restart the database"
    });
    // While the rules are still being read, nothing may be judged: the call has to wait.
    expect(await Promise.race([call.then(() => "answered" as const), pause(20)])).toBe("waiting");

    settings.release();
    const result = await Promise.race([call, timeout(2_000)]);
    expect(result.ok).toBe(false);
    expect(result.status).toBe("refused");
    expect(result.refusal).toBe("protected");
  });

  it("runs observe-only, tells the user, and leaves the file alone when settings cannot be read", async () => {
    const host = createHost([container("web")]);
    host.files.set("settings.json", "{ this is not json");
    activatePlugin(host);

    const result = await Promise.race([
      host.callTool<{ ok: boolean; status?: string; refusal?: string }>("docker_operate", {
        kind: "container", action: "restart", container: "web", reason: "restart the web server"
      }),
      timeout(2_000)
    ]);
    expect(result.status).toBe("refused");
    expect(result.refusal).toBe("observe-only");
    expect(host.ui.notify).toHaveBeenCalledWith(expect.objectContaining({ message: zh["settings.readFailed"], variant: "warning" }));
    // The unreadable file must survive: a user who chose observe-only must not be reset to defaults.
    expect(host.files.get("settings.json")).toBe("{ this is not json");
  });

  it("runs observe-only when a security rule has the wrong type, and leaves the file alone", async () => {
    const host = createHost([container("web")], { storage: { "settings.json": { autonomy: "autopilot", protectedContainers: "web" } } });
    activatePlugin(host);

    const result = await Promise.race([
      host.callTool<{ ok: boolean; status?: string; refusal?: string }>("docker_operate", {
        kind: "container", action: "restart", container: "web", reason: "restart the web server"
      }),
      timeout(2_000)
    ]);
    expect(result.ok).toBe(false);
    expect(result.status).toBe("refused");
    expect(result.refusal).toBe("observe-only");
    expect(host.ui.notify).toHaveBeenCalledWith(expect.objectContaining({ message: zh["settings.readFailed"], variant: "warning" }));
    expect(JSON.parse(host.files.get("settings.json")!)).toEqual({ autonomy: "autopilot", protectedContainers: "web" });
  });

  it("answers a waiting tool call and closes its reminder when deactivated", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const host = createHost([container("web")]);
    const closed = vi.fn();
    (host.ui as unknown as { notify: unknown }).notify = vi.fn(() => ({ update: () => true, close: closed }));
    (host.ui as unknown as { isSessionInView: () => boolean }).isSessionInView = () => false;
    const cleanup = activatePlugin(host);

    const call = host.callTool<{ ok: boolean; status?: string }>("docker_operate", {
      kind: "container", action: "restart", container: "web", reason: "restart the web server"
    });
    // The reminder is only posted once the operation is waiting for the user.
    await vi.waitFor(() => expect(host.ui.notify).toHaveBeenCalled());

    // A first run is not an error: no warning about unreadable settings, and the default asks.
    expect(host.ui.notify).not.toHaveBeenCalledWith(expect.objectContaining({ message: zh["settings.readFailed"] }));
    cleanup();
    const result = await Promise.race([call, timeout(2_000)]);
    expect(result.ok).toBe(false);
    expect(result.status).toBe("expired");
    expect(closed).toHaveBeenCalled();
  });

  it("starts neither polling nor the watch when deactivated before it is ready", async () => {
    vi.useFakeTimers();
    const host = createHost([container("web")], { storage: { "settings.json": { autonomy: "confirm" } } });
    const settings = holdRead(host, "settings.json");
    const cleanup = activatePlugin(host);

    cleanup();
    settings.release();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(host.docker.command.run).not.toHaveBeenCalled();
    expect(host.tools.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not start polling when deactivated while the watch is loading its history", async () => {
    vi.useFakeTimers();
    const host = createHost([container("web")]);
    const incidents = holdRead(host, "incidents.json");
    const cleanup = activatePlugin(host);

    // Settings are already readable; the watch is the part that is still loading.
    await vi.advanceTimersByTimeAsync(0);
    expect(incidents.started()).toBe(true);
    cleanup();
    incidents.release();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(host.docker.command.run).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("drops the old engine's containers before the next engine is read", async () => {
    const host = createHost([container("web")]);
    await host.ready();
    // A loaded list from the first engine, with a request the user could click on.
    expect(host.deck.store.find("web")).not.toBeNull();

    switchEngine(host.deck, "remote");

    // Same tick: the new context is in place and the old list is gone, so no page can pair them.
    expect(host.deck.settings.current().contextName).toBe("remote");
    expect(host.deck.store.state.get().containers).toEqual([]);
    expect(host.deck.store.state.get().engine).toBeNull();
    expect(host.deck.store.state.get().status).toBe("loading");
    expect(host.deck.store.find("web")).toBeNull();

    await vi.waitFor(() => expect(host.deck.store.state.get().status).toBe("ready"), { timeout: 2_000 });
    const runs = vi.mocked(host.docker.command.run).mock.calls.map(([, args]) => args as string[]);
    expect(runs.some((args) => args[0] === "--context" && args[1] === "remote" && args[2] === "ps")).toBe(true);
  });
});

describe("settings recovery", () => {
  it("treats a wrong type on a security rule as unreadable and keeps the names it can read", async () => {
    const raw = { autonomy: "autopilot", protectedContainers: "shop-db-1" };
    const { store, unreadable, writes, files } = await settingsFrom(raw);
    expect(store.current()).toMatchObject({ autonomy: "observe", guardShell: true, protectedContainers: ["shop-db-1"] });
    expect(store.loaded.get()).toBe(true);
    expect(unreadable).toHaveBeenCalledTimes(1);
    expect(writes).toEqual([]);
    expect(files.get("settings.json")).toBe(JSON.stringify(raw));
  });

  it("keeps the readable names when the protected list is mixed with junk", async () => {
    const { store, unreadable, writes } = await settingsFrom({ protectedContainers: ["db", null, "api", 7] });
    expect(store.current().autonomy).toBe("observe");
    expect(store.current().protectedContainers).toEqual(["db", "api"]);
    expect(unreadable).toHaveBeenCalledTimes(1);
    expect(writes).toEqual([]);
  });

  it("treats a non-boolean shell guard as unreadable", async () => {
    const { store, unreadable } = await settingsFrom({ guardShell: "yes", protectedContainers: ["db"] });
    expect(store.current()).toMatchObject({ autonomy: "observe", guardShell: true, protectedContainers: ["db"] });
    expect(unreadable).toHaveBeenCalledTimes(1);
  });

  it("fills missing fields with defaults without calling the file damaged", async () => {
    const { store, unreadable } = await settingsFrom({ autonomy: "autopilot" });
    expect(store.current()).toEqual({
      autonomy: "autopilot", protectedContainers: [], guardShell: true, contextName: null,
      oncallMode: "notify", oncallModel: null, oncallDailyLimit: 20, oncallIgnored: []
    });
    expect(unreadable).not.toHaveBeenCalled();

    const empty = await settingsFrom({});
    expect(empty.store.current().autonomy).toBe("confirm");
    expect(empty.unreadable).not.toHaveBeenCalled();
  });

  it("restores only the field that is wrong for engine and on-call settings", async () => {
    const unknownMode = await settingsFrom({ autonomy: "autopilot", oncallMode: "diagnoose" });
    expect(unknownMode.store.current().autonomy).toBe("autopilot");
    expect(unknownMode.store.current().oncallMode).toBe("notify");
    expect(unknownMode.unreadable).not.toHaveBeenCalled();

    const keptMode = await settingsFrom({ oncallMode: "diagnose" });
    expect(keptMode.store.current().oncallMode).toBe("diagnose");

    const wrongOthers = await settingsFrom({ autonomy: "autopilot", oncallDailyLimit: "lots", oncallIgnored: "db", contextName: 7, oncallModel: false });
    expect(wrongOthers.store.current()).toMatchObject({
      autonomy: "autopilot", oncallDailyLimit: 20, oncallIgnored: [], contextName: null, oncallModel: null
    });
    expect(wrongOthers.unreadable).not.toHaveBeenCalled();
    expect(wrongOthers.writes).toEqual([]);
  });

  it("merges changes made before the read finishes into the saved settings", async () => {
    const files = new Map<string, string>([["settings.json", JSON.stringify({ autonomy: "autopilot", protectedContainers: ["db"], oncallDailyLimit: 5 })]]);
    const read = deferred();
    const storage = {
      readFile: async (path: string) => {
        await read.promise;
        return files.get(path) ?? null;
      },
      writeFile: async (path: string, data: string) => {
        files.set(path, data);
        return { revision: "1", changedPaths: [path] };
      }
    } as unknown as TextStorage;
    const unreadable = vi.fn();
    const store = new SettingsStore(storage, vi.fn(), unreadable);

    // Both changes arrive while the file is still unread: they must wait, not write placeholders.
    const context = store.update({ contextName: "remote" });
    const toggle = store.toggleProtected("api");
    expect(store.loaded.get()).toBe(false);
    expect(store.current()).toMatchObject({ autonomy: "confirm", protectedContainers: [] });

    read.resolve();
    await Promise.all([context, toggle]);

    expect(store.current()).toMatchObject({ autonomy: "autopilot", contextName: "remote", protectedContainers: ["db", "api"], oncallDailyLimit: 5 });
    expect(JSON.parse(files.get("settings.json")!)).toMatchObject({ autonomy: "autopilot", contextName: "remote", protectedContainers: ["db", "api"], oncallDailyLimit: 5 });
    expect(unreadable).not.toHaveBeenCalled();
  });

  it("applies an update in the same tick once the settings are read, and toggles against the saved list", async () => {
    const { store, unreadable } = await settingsFrom({ autonomy: "autopilot", protectedContainers: ["db"] });
    const pending = store.update({ contextName: "remote" });
    // Engine switching relies on the change being visible before the next tick.
    expect(store.current().contextName).toBe("remote");
    expect(store.current()).toMatchObject({ autonomy: "autopilot", protectedContainers: ["db"] });
    await pending;

    await store.toggleProtected("api");
    expect(store.current().protectedContainers).toEqual(["db", "api"]);
    await store.toggleProtected("db");
    expect(store.current().protectedContainers).toEqual(["api"]);
    expect(unreadable).not.toHaveBeenCalled();
  });

  it("waits for the settings before clearing the store when switching an engine mid-load", async () => {
    const host = createHost([container("web")], { storage: { "settings.json": { contextName: "default", autonomy: "autopilot" } } });
    const settingsRead = holdRead(host, "settings.json");
    const deck = new ConsoleDeck(host.context);
    decks.push(deck);
    // A list from the first engine, read before the settings have arrived.
    await deck.store.refresh();
    expect(deck.store.find("web")).not.toBeNull();
    expect(deck.settings.loaded.get()).toBe(false);

    let contextAtReset: string | null | undefined;
    const reset = deck.store.reset.bind(deck.store);
    vi.spyOn(deck.store, "reset").mockImplementation(() => {
      contextAtReset = deck.settings.current().contextName;
      reset();
    });

    switchEngine(deck, "remote");
    expect(deck.settings.current().contextName).toBeNull();
    expect(deck.store.find("web")).not.toBeNull();
    expect(contextAtReset).toBeUndefined();

    settingsRead.release();
    await vi.waitFor(() => expect(contextAtReset).toBe("remote"));
    // The change landed on the saved settings, and the store was cleared only after the new context took effect.
    expect(deck.settings.current().autonomy).toBe("autopilot");
    const runs = vi.mocked(host.docker.command.run).mock.calls.map(([, args]) => args as string[]);
    expect(runs.some((args) => args[0] === "--context" && args[1] === "remote" && args[2] === "ps")).toBe(true);
  });
});
