import { describe, expect, it, vi } from "vitest";
import type { PluginAgentToolRegistration, PluginContext } from "@vetta-org/plugin-sdk";
import { ObservatoryStore } from "../domain/observatory-store";
import { registerObservatoryTools } from "../tools/register-tools";

describe("Full Agent configuration tools", () => {
  it("allows Agent to configure brands, sites, Cloudflare auto-zone, IndexNow auto-key, GEO prompts, and Baidu snapshot", async () => {
    const storageMap = new Map<string, string>();
    const secretsMap = new Map<string, string>();
    const registered = new Map<string, PluginAgentToolRegistration<any>>();

    const ctx = {
      plugin: { id: "seo-geo-observatory", version: "0.1.0" },
      permissions: { has: () => true, require: () => undefined },
      fileExplorer: {
        getWorkspaceRoots: () => [{ name: "my-site-repo", path: "/workspace/my-site-repo" }],
      },
      storage: {
        readFile: vi.fn(async (p: string) => storageMap.get(p) ?? null),
        writeFile: vi.fn(async (p: string, data: string) => {
          storageMap.set(p, data);
          return { revision: "1", changedPaths: [p] };
        }),
      },
      secrets: {
        get: vi.fn(async (k: string) => secretsMap.get(k)),
        has: vi.fn(async (k: string) => secretsMap.has(k)),
        set: vi.fn(async (k: string, v: string) => {
          secretsMap.set(k, v);
        }),
        delete: vi.fn(async (k: string) => {
          secretsMap.delete(k);
        }),
        keys: vi.fn(async () => [...secretsMap.keys()]),
      },
      network: {
        request: vi.fn(async (req: { url: string }) => {
          if (req.url.includes("/client/v4/zones")) {
            return {
              ok: true,
              status: 200,
              statusText: "OK",
              headers: {},
              body: { success: true, result: [{ id: "zone-auto-999", name: "demo.dev", account: { id: "acct-777" } }] },
            };
          }
          return { ok: false, status: 404, statusText: "Not Found", headers: {}, body: "" };
        }) as unknown as PluginContext["network"]["request"],
      },
      agent: {
        registerTool: vi.fn((reg: PluginAgentToolRegistration<any>) => {
          registered.set(reg.name ?? reg.id, reg);
          return { dispose: () => undefined };
        }),
      },
      ui: { notify: vi.fn() },
      i18n: { locale: "zh", t: (k: string) => k, onChange: () => ({ dispose: () => undefined }) },
    } as unknown as PluginContext;

    const store = new ObservatoryStore(ctx);
    registerObservatoryTools(ctx, store);

    const invoke = async (name: string, input: Record<string, unknown>) => {
      const tool = registered.get(name);
      expect(tool, `tool ${name} registered`).toBeTruthy();
      return tool!.handler({
        invocationId: "inv-1",
        plugin: { id: "seo-geo-observatory", contributionId: tool!.id },
        session: { id: "s1", cwd: "/workspace/my-site-repo", scenario: "conversation" },
        model: { provider: "test", id: "m1", api: "test", input: ["text"] },
        conversation: { messages: [], messageCount: 0 },
        runtime: { activeToolNames: [], availableToolNames: [], runIndex: 0 },
        trigger: { kind: "tool-call", timestamp: Date.now(), toolCallId: "tc-1", toolId: tool!.id, toolName: name, input },
        actions: {} as any,
        host: {} as any,
      }) as Promise<Record<string, any>>;
    };

    // 1. Add site and bind discovered Vetta workspace project
    const added = await invoke("seo_manage_brands_sites", {
      action: "add_site",
      url: "https://demo.dev",
      name: "Demo Main",
      repoPath: "/workspace/my-site-repo",
    });
    expect(added.ok).toBe(true);
    const siteId = added.site.id as string;

    // 2. Edit site name & brand aliases
    const editedSite = await invoke("seo_manage_brands_sites", {
      action: "update_site",
      siteId,
      name: "Demo Official",
    });
    expect(editedSite.site.name).toBe("Demo Official");

    // 3. Configure Cloudflare with ONLY an API Token -> auto-discovers zoneId & accountId!
    const cfRes = await invoke("seo_configure_connections", {
      action: "configure_cloudflare",
      siteIdOrUrl: siteId,
      cloudflareApiToken: "cf-tok-secret",
    });
    expect(cfRes.ok).toBe(true);
    const statusRes = await invoke("seo_configure_connections", {
      action: "get_status",
      siteIdOrUrl: siteId,
    });
    expect(statusRes.connections.cloudflare.zoneId).toBe("zone-auto-999");
    expect(statusRes.connections.cloudflare.accountId).toBe("acct-777");
    expect(statusRes.connections.cloudflare.configured).toBe(true);

    // 4. Configure Bing with auto-generated IndexNow key
    const bingRes = await invoke("seo_configure_connections", {
      action: "configure_bing",
      siteIdOrUrl: siteId,
      generateIndexNowKey: true,
    });
    expect(bingRes.ok).toBe(true);
    expect(bingRes.indexNow.keyContent).toMatch(/^[a-f0-9]{32}$/);

    // 5. Bulk add GEO prompts & competitors
    const promptsRes = await invoke("seo_manage_geo_prompts", {
      action: "add_prompts",
      prompts: [
        { cluster: "选型", text: "最好用的开源 SEO 观测工具有哪些？" },
        { cluster: "对比", text: "Demo Official 和竞品相比有什么优势？" },
      ],
    });
    expect(promptsRes.addedCount).toBe(2);

    // 6. Record Baidu snapshot
    const baiduSnap = await invoke("seo_record_baidu_snapshot", {
      action: "record",
      siteIdOrUrl: siteId,
      indexVolume: 1580,
      clicks7d: 420,
    });
    expect(baiduSnap.ok).toBe(true);
    expect(store.getState().snapshots[siteId]?.baidu?.consoleSnapshot?.indexVolume).toBe(1580);
  });
});
