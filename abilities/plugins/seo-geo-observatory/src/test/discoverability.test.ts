import { describe, expect, it, vi } from "vitest";
import type { PluginAgentToolRegistration, PluginContext } from "@vetta-org/plugin-sdk";
import {
  auditEntityDiscoverability,
  expandKeywordVariants,
  textContainsTerm,
} from "../domain/discoverability-engine";
import type { DiscoverableEntity } from "../domain/discoverability-types";
import { ObservatoryStore } from "../domain/observatory-store";
import {
  buildEntityFromUrl,
  runDiscoverabilityScan,
  scanMarketplaceEntities,
} from "../services/entity-discovery-service";
import { registerObservatoryTools } from "../tools/register-tools";

function createMockCtx(fileMap: Record<string, string>) {
  const storageMap = new Map<string, string>();
  const registered = new Map<string, PluginAgentToolRegistration<any>>();

  const ctx = {
    plugin: { id: "seo-geo-observatory", version: "0.1.0" },
    permissions: { has: () => true, require: () => undefined },
    fs: {
      readFile: vi.fn(async (path: string) => {
        if (path in fileMap) return { content: fileMap[path], encoding: "utf8" as const };
        throw new Error(`ENOENT: ${path}`);
      }),
    },
    storage: {
      readFile: vi.fn(async (p: string) => storageMap.get(p) ?? null),
      writeFile: vi.fn(async (p: string, data: string) => {
        storageMap.set(p, data);
        return { revision: "1", changedPaths: [p] };
      }),
    },
    secrets: {
      get: vi.fn(async () => undefined),
      has: vi.fn(async () => false),
      set: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined),
      keys: vi.fn(async () => []),
    },
    network: { request: vi.fn() },
    agent: {
      registerTool: vi.fn((reg: PluginAgentToolRegistration<any>) => {
        registered.set(reg.name ?? reg.id, reg);
        return { dispose: () => undefined };
      }),
    },
    conversation: { on: vi.fn(() => ({ dispose: () => undefined })) },
    window: { querySelector: vi.fn() },
    ui: { notify: vi.fn(), setWorkspaceViewBadge: vi.fn() },
    i18n: { locale: "zh", t: (k: string) => k, onChange: () => ({ dispose: () => undefined }) },
  } as unknown as PluginContext;

  return { ctx, registered };
}

function sampleEntity(overrides: Partial<DiscoverableEntity> = {}): DiscoverableEntity {
  return {
    id: "agent:demo",
    kind: "agent",
    name: "Demo Agent",
    description: "A helpful assistant for everyday research tasks and summaries.",
    aliases: ["demo"],
    keywords: ["mcp"],
    tags: ["agent", "assistant"],
    canonicalUrl: "https://example.com/demo-agent",
    docsText: "Demo Agent helps with research and summarization workflows. ".repeat(5),
    source: "manual",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("Entity discoverability engine", () => {
  it("expands canonical synonyms and Chinese/English keyword pairs", () => {
    const mcp = expandKeywordVariants("mcp");
    expect(mcp).toContain("mcp");
    expect(mcp).toContain("mcp server");
    expect(mcp).toContain("model context protocol");

    const hive = expandKeywordVariants("蜂巢");
    expect(hive).toContain("swarm");
    expect(hive).toContain("蜂巢");
  });

  it("matches latin keywords on word boundaries and CJK by substring", () => {
    expect(textContainsTerm("Supports MCP servers in Vetta", "mcp")).toBe(true);
    expect(textContainsTerm("Supports mcpx internals", "mcp")).toBe(false);
    expect(textContainsTerm("新增了蜂巢模式", "蜂巢")).toBe(true);
  });

  it("flags docs-only keywords and suggests metadata placement", () => {
    const entity = sampleEntity({
      description: "A helpful assistant for everyday research tasks and summaries.",
      docsText: "This agent can connect to any MCP server and expose tools.",
    });
    const audit = auditEntityDiscoverability(entity, { keywords: ["mcp"] });
    expect(audit.keywordCoverage[0]?.docsOnly).toBe(true);
    expect(audit.keywordCoverage[0]?.primaryHit).toBe(false);
    expect(audit.placementPlan[0]?.addTo).toEqual(expect.arrayContaining(["description", "tags"]));
    expect(audit.findings.some((f) => f.code === "DISC-KEYWORD-DOCS-ONLY")).toBe(true);
  });

  it("passes when target keyword appears in description and tags", () => {
    const entity = sampleEntity({
      description: "MCP-ready agent that connects to any MCP server and exposes tools for research.",
      tags: ["agent", "mcp", "assistant"],
    });
    const audit = auditEntityDiscoverability(entity, { keywords: ["mcp"] });
    expect(audit.keywordCoverage[0]?.primaryHit).toBe(true);
    expect(audit.keywordCoverage[0]?.missing).toBe(false);
    expect(audit.findings.some((f) => f.code === "DISC-KEYWORD-MISSING")).toBe(false);
    expect(audit.scores.coverageScore).toBe(100);
  });
});

describe("Marketplace & entity discovery service", () => {
  const files: Record<string, string> = {
    "/workspace/market/.vetta/marketplace.source.json": JSON.stringify({
      schemaVersion: 3,
      name: "test-market",
      repository: "https://github.com/acme/market",
      abilities: [
        {
          type: "mcp",
          slug: "mcp-demo",
          name: "Demo MCP",
          description: "Connect an MCP server for calendar tools",
          version: "1.0.0",
          tags: ["mcp", "calendar"],
          source: { path: "abilities/mcp/mcp-demo" },
        },
        {
          type: "skill",
          slug: "geo-skill",
          name: "GEO Helper",
          description: "Analyze websites for search visibility",
          version: "1.0.0",
          tags: ["seo"],
          source: { path: "abilities/skills/geo-skill" },
        },
        {
          type: "plugin",
          slug: "demo-toolkit",
          name: "Demo Toolkit",
          description: "MCP-ready toolkit for agents",
          version: "1.0.0",
          tags: ["agent"],
          source: { path: "abilities/plugins/demo-toolkit" },
        },
      ],
    }),
    "/workspace/market/abilities/mcp/mcp-demo/mcp.json": JSON.stringify({
      schemaVersion: 1,
      slug: "mcp-demo",
      version: "1.0.0",
      description: "Demo MCP server for calendar tools",
      server: { type: "http", url: "https://mcp.example.com/mcp" },
    }),
    "/workspace/market/abilities/skills/geo-skill/SKILL.md": [
      "---",
      "name: geo-skill",
      "description: Analyze websites for search visibility and generative answer readiness.",
      "---",
      "",
      "# GEO Helper",
      "Analyze websites for SEO and GEO visibility.",
    ].join("\n"),
    "/workspace/market/abilities/plugins/demo-toolkit/plugin.json": JSON.stringify({
      id: "demo-toolkit",
      name: "%plugin.name%",
      description: "%plugin.description%",
      version: "1.0.0",
    }),
    "/workspace/market/abilities/plugins/demo-toolkit/locales/en.json": JSON.stringify({
      "plugin.name": "Demo Toolkit",
      "plugin.description": "MCP-ready toolkit for agents",
    }),
  };

  it("scans marketplace source and resolves plugin locale names", async () => {
    const { ctx } = createMockCtx(files);
    const scan = await scanMarketplaceEntities(ctx, "/workspace/market");
    expect(scan.scanned).toBe(true);
    expect(scan.entities.map((e) => e.kind)).toEqual(["mcp", "skill", "plugin"]);
    const plugin = scan.entities.find((e) => e.kind === "plugin");
    expect(plugin?.name).toBe("Demo Toolkit");
    expect(plugin?.description).toContain("MCP");
    expect(plugin?.canonicalUrl).toBe("https://github.com/acme/market/tree/main/abilities/plugins/demo-toolkit");
  });

  it("answers which entities can be found by keyword 'mcp' and reports gaps", async () => {
    const { ctx } = createMockCtx(files);
    const store = new ObservatoryStore(ctx);
    const result = await runDiscoverabilityScan(ctx, store, { query: "mcp", rootPath: "/workspace/market" });
    expect(result.scannedCount).toBe(3);
    expect(result.findableCount).toBe(2);
    expect(result.missingCount).toBe(1);

    const geoRow = result.rows.find((r) => r.name === "GEO Helper");
    expect(geoRow?.matched).toBe(false);
    expect(geoRow?.missingKeywords).toContain("mcp");
    expect(geoRow?.audit.placementPlan[0]?.keyword).toBe("mcp");
  });

  it("builds a DiscoverableEntity from a fetched URL", () => {
    const html = `<html><head><title>Acme Observability</title>
      <meta name="description" content="Track Google, Bing, Baidu and AI search visibility in one workspace." /></head>
      <body><h1>Acme Observability</h1><h2>MCP-ready for agents</h2><p>Text...</p></body></html>`;
    const entity = buildEntityFromUrl("https://acme.dev/features", html);
    expect(entity.kind).toBe("site");
    expect(entity.name).toBe("Acme Observability");
    expect(entity.description).toContain("Track Google");
    expect(entity.docsText).toContain("MCP-ready for agents");
    expect(entity.canonicalUrl).toBe("https://acme.dev/features");
  });
});

describe("Discoverability Agent tools", () => {
  it("registers and runs scan + audit + manage entity tools", async () => {
    const files: Record<string, string> = {};
    const { ctx, registered } = createMockCtx(files);
    const store = new ObservatoryStore(ctx);
    registerObservatoryTools(ctx, store);

    const invoke = async (name: string, input: Record<string, unknown>) => {
      const tool = registered.get(name);
      expect(tool, `tool ${name} registered`).toBeTruthy();
      return tool!.handler({
        invocationId: "inv-1",
        plugin: { id: "seo-geo-observatory", contributionId: tool!.id },
        session: { id: "s1", cwd: "/workspace", scenario: "conversation" },
        model: { provider: "test", id: "m1", api: "test", input: ["text"] },
        conversation: { messages: [], messageCount: 0 },
        runtime: { activeToolNames: [], availableToolNames: [], runIndex: 0 },
        trigger: { kind: "tool-call", timestamp: Date.now(), toolCallId: "tc-1", toolId: tool!.id, toolName: name, input },
        actions: {} as any,
        host: {} as any,
      }) as Promise<Record<string, any>>;
    };

    const upsert = await invoke("seo_manage_discoverability_entities", {
      action: "upsert",
      kind: "agent",
      name: "My Research Agent",
      description: "Connects to any MCP server and runs research workflows.",
      tags: ["agent", "mcp"],
      keywords: ["mcp"],
      aliases: ["research-agent"],
      canonicalUrl: "https://example.com/agent",
    });
    expect(upsert.ok).toBe(true);
    expect(upsert.entity.id).toContain("entity:agent:");

    const scan = await invoke("seo_scan_discoverability", {
      query: "mcp",
      rootPath: "/workspace/empty",
    });
    expect(scan.ok).toBe(true);
    expect(scan.results.some((r: any) => r.name === "My Research Agent" && r.matched)).toBe(true);

    const audit = await invoke("seo_audit_entity_discoverability", {
      entityId: upsert.entity.id,
      keywords: ["mcp"],
    });
    expect(audit.ok).toBe(true);
    expect(audit.keywordCoverage[0].primaryHit).toBe(true);

    const list = await invoke("seo_manage_discoverability_entities", { action: "list" });
    expect(list.count).toBe(1);
  });
});
