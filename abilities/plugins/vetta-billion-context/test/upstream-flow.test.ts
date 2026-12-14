import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBillionContext, type BillionContext } from "../src/billion-context";
import { DEEPSEEK_DRAFT, FIRST_ADDRESS, fixture } from "./helpers";

let active: BillionContext | undefined;
afterEach(async () => { await active?.dispose(); active = undefined; vi.useRealTimers(); });

function setup(initial = {}) {
  const f = fixture(initial);
  active = createBillionContext(f.context);
  return { f, billionContext: active };
}
async function idUpstream(billionContext: BillionContext) {
  const [upstream] = await billionContext.listUpstreams();
  return upstream!.id;
}

describe("adding an upstream", () => {
  it("publishes one provider that routes through the proxy and hands context management to it", async () => {
    const { f, billionContext } = setup();

    await expect(billionContext.saveUpstream(DEEPSEEK_DRAFT)).resolves.toEqual({ ok: true });

    const id = await idUpstream(billionContext);
    expect(f.published()).toEqual({
      [id]: {
        baseUrl: `${f.address()}/bili/https://api.deepseek.com/v1`,
        apiKey: "sk-deepseek",
        api: "openai-completions",
        displayName: "DeepSeek · Billion Context",
        contextManagement: "external",
        models: [{ id: "deepseek-chat", name: "DeepSeek Chat", api: "openai-completions", contextWindow: 128000, maxTokens: 8192 }]
      }
    });
  });

  it("keeps the key in the credential vault and out of plugin storage", async () => {
    const { f, billionContext } = setup();
    await billionContext.saveUpstream(DEEPSEEK_DRAFT);

    const id = await idUpstream(billionContext);
    expect(f.secrets.get(`upstream-key-${id}`)).toBe("sk-deepseek");
    expect(JSON.stringify([...f.storage.values()])).not.toContain("sk-deepseek");
  });

  it("writes the declared model windows into the proxy config and leaves the update switches off", async () => {
    const { f, billionContext } = setup({ phase: "stopped" });
    await billionContext.saveUpstream({
      ...DEEPSEEK_DRAFT,
      models: [...DEEPSEEK_DRAFT.models, { id: "deepseek-reasoner", name: "", contextWindow: "64,000", maxTokens: "" }, { id: "no-window", name: "", contextWindow: "", maxTokens: "" }]
    });

    expect(f.proxyConfig()).toMatchObject({
      host: "127.0.0.1",
      autoUpdate: false,
      advisoryCheck: false,
      releaseNotesCheck: false,
      storage: { sqliteAutoDownload: false },
      providers: {
        "https://api.deepseek.com/v1": {
          models: { "deepseek-chat": { context: 128000, output: 8192 }, "deepseek-reasoner": { context: 64000 } }
        }
      }
    });
    expect(Object.keys(f.proxyConfig()!.providers["https://api.deepseek.com/v1"]!.models)).not.toContain("no-window");
  });

  it("restarts the running proxy so it reads the new windows, then publishes the new address", async () => {
    const { f, billionContext } = setup();

    await billionContext.saveUpstream(DEEPSEEK_DRAFT);

    expect(f.services.restart).toHaveBeenCalledTimes(1);
    const [provider] = Object.values(f.published());
    expect(provider?.baseUrl).toBe(`${f.address()}/bili/https://api.deepseek.com/v1`);
    expect(provider?.baseUrl?.startsWith(FIRST_ADDRESS)).toBe(false);
  });

  it("installs and starts the proxy for the first upstream, writing its config before the first start", async () => {
    const { f, billionContext } = setup({ phase: "stopped", installed: false });
    const order: string[] = [];
    f.services.install.mockImplementation(async () => { order.push("install"); return f.setStatus({ installed: true }); });
    f.services.writeDataFile.mockImplementation(async (_id, path, data) => { order.push("config"); f.dataFiles.set(path, data); });
    f.services.start.mockImplementation(async () => { order.push("start"); return f.setStatus({ phase: "ready" }); });
    const bundled = readFileSync(resolve(process.cwd(), "service/billion-context-service.zip"));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(bundled)));

    await billionContext.saveUpstream(DEEPSEEK_DRAFT);

    expect(order).toEqual(["install", "config", "start"]);
    vi.unstubAllGlobals();
  });

  it("refuses an incomplete form without touching the host", async () => {
    const { f, billionContext } = setup();

    const result = await billionContext.saveUpstream({ ...DEEPSEEK_DRAFT, name: " ", baseUrl: "ftp://x", apiKey: "" });

    expect(result).toMatchObject({ ok: false, errors: { name: "nameRequired", baseUrl: "baseUrlInvalid", apiKey: "keyRequired" } });
    expect(f.published()).toEqual({});
    expect(f.services.writeDataFile).not.toHaveBeenCalled();
    expect(await billionContext.listUpstreams()).toEqual([]);
  });

  it("rejects an address that carries credentials or a query", async () => {
    const { billionContext } = setup();
    await expect(billionContext.saveUpstream({ ...DEEPSEEK_DRAFT, baseUrl: "https://user:pw@api.example.com/v1" }))
      .resolves.toMatchObject({ ok: false, errors: { baseUrl: "baseUrlCredentials" } });
    await expect(billionContext.saveUpstream({ ...DEEPSEEK_DRAFT, baseUrl: "https://api.example.com/v1?key=1" }))
      .resolves.toMatchObject({ ok: false, errors: { baseUrl: "baseUrlInvalid" } });
  });
});

describe("editing and removing upstreams", () => {
  it("republishes the edited upstream, keeps the saved key when the field is left blank, and restarts only when the proxy config changed", async () => {
    const { f, billionContext } = setup();
    await billionContext.saveUpstream(DEEPSEEK_DRAFT);
    const id = await idUpstream(billionContext);
    f.services.restart.mockClear();

    await billionContext.saveUpstream({ ...DEEPSEEK_DRAFT, id, name: "DeepSeek (work)", apiKey: "" });
    expect(f.published()[id]).toMatchObject({ displayName: "DeepSeek (work) · Billion Context", apiKey: "sk-deepseek" });
    expect(f.services.restart).not.toHaveBeenCalled();

    await billionContext.saveUpstream({ ...DEEPSEEK_DRAFT, id, apiKey: "", models: [{ id: "deepseek-chat", name: "", contextWindow: "64000", maxTokens: "" }] });
    expect(f.services.restart).toHaveBeenCalledTimes(1);
    expect(f.published()[id]?.models).toEqual([{ id: "deepseek-chat", api: "openai-completions", contextWindow: 64000 }]);
    expect(f.proxyConfig()?.providers["https://api.deepseek.com/v1"]?.models["deepseek-chat"]).toEqual({ context: 64000 });
  });

  it("publishes the provider without a key field when the vault no longer holds its key", async () => {
    const { f, billionContext } = setup();
    await billionContext.saveUpstream(DEEPSEEK_DRAFT);
    const id = await idUpstream(billionContext);

    f.secrets.delete(`upstream-key-${id}`);
    await billionContext.syncProviders();

    expect(f.published()[id]).toMatchObject({ displayName: "DeepSeek · Billion Context" });
    expect(f.published()[id]).not.toHaveProperty("apiKey");
  });

  it("replaces a changed key with the new one", async () => {
    const { f, billionContext } = setup();
    await billionContext.saveUpstream(DEEPSEEK_DRAFT);
    const id = await idUpstream(billionContext);

    await billionContext.saveUpstream({ ...DEEPSEEK_DRAFT, id, apiKey: "sk-rotated" });

    expect(f.published()[id]?.apiKey).toBe("sk-rotated");
  });

  it("removes only the removed upstream's provider and its key", async () => {
    const { f, billionContext } = setup();
    await billionContext.saveUpstream(DEEPSEEK_DRAFT);
    await billionContext.saveUpstream({ ...DEEPSEEK_DRAFT, name: "Claude", protocol: "anthropic-messages", baseUrl: "https://api.anthropic.com", apiKey: "sk-ant", models: [] });
    const [first, second] = await billionContext.listUpstreams();

    await billionContext.removeUpstream(first!.id);

    expect(Object.keys(f.published())).toEqual([second!.id]);
    expect(f.secrets.has(`upstream-key-${first!.id}`)).toBe(false);
    expect(f.proxyConfig()?.providers).not.toHaveProperty("https://api.deepseek.com/v1");
  });

  it("still drops a removed upstream's provider while the proxy is stopped, and leaves the others at their old address", async () => {
    const { f, billionContext } = setup();
    await billionContext.saveUpstream(DEEPSEEK_DRAFT);
    await billionContext.saveUpstream({ ...DEEPSEEK_DRAFT, name: "Claude", protocol: "anthropic-messages", baseUrl: "https://api.anthropic.com", apiKey: "sk-ant", models: [] });
    const [first, second] = await billionContext.listUpstreams();
    const before = f.published()[second!.id]!.baseUrl;
    await billionContext.stopService();

    await billionContext.removeUpstream(first!.id);

    const after = f.published();
    expect(Object.keys(after)).toEqual([second!.id]);
    expect(after[second!.id]).toMatchObject({ baseUrl: before, apiKey: "sk-ant", contextManagement: "external" });
  });
});

describe("the proxy address changes", () => {
  it("rewrites every provider base URL when the service comes back on another port", async () => {
    const { f, billionContext } = setup();
    await billionContext.saveUpstream(DEEPSEEK_DRAFT);
    const id = await idUpstream(billionContext);

    const moved = f.moveService();

    await vi.waitFor(() => expect(f.published()[id]?.baseUrl).toBe(`${moved}/bili/https://api.deepseek.com/v1`));
    expect(f.published()[id]).toMatchObject({ apiKey: "sk-deepseek", contextManagement: "external" });
  });

  it("publishes on activation when the service is already running, with the real key", async () => {
    const f = fixture();
    f.storage.set("upstreams.json", JSON.stringify({ schemaVersion: 1, upstreams: [{ id: "u-abc123", name: "Kimi", protocol: "openai-completions", baseUrl: "https://api.moonshot.cn/v1", models: [{ id: "kimi-k2" }] }] }));
    f.secrets.set("upstream-key-u-abc123", "sk-kimi");

    active = createBillionContext(f.context);

    await vi.waitFor(() => expect(f.published()["u-abc123"]).toMatchObject({
      baseUrl: `${FIRST_ADDRESS}/bili/https://api.moonshot.cn/v1`, apiKey: "sk-kimi", displayName: "Kimi · Billion Context"
    }));
  });

  it("reports a failed publish instead of swallowing it", async () => {
    const f = fixture();
    f.replaceOwnedProviders.mockRejectedValue(new Error("host refused"));
    active = createBillionContext(f.context);

    await expect(active.saveUpstream(DEEPSEEK_DRAFT)).rejects.toThrow("host refused");
    expect(f.context.ui.notify).toHaveBeenCalledWith(expect.objectContaining({ message: "error.publish", variant: "error" }));
  });
});
