import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import type { ObservatoryStore } from "../domain/observatory-store";
import { runDiscoverabilityScan } from "../services/entity-discovery-service";

interface ScanDiscoverabilityInput {
  query?: string;
  keywords?: string[];
  rootPath?: string;
  includeTracked?: boolean;
  includeSaved?: boolean;
  includeCatalog?: boolean;
}

export function registerScanDiscoverabilityTool(ctx: PluginContext, store: ObservatoryStore): Disposable {
  return ctx.agent.registerTool<ScanDiscoverabilityInput>({
    id: "seo-scan-discoverability",
    name: "seo_scan_discoverability",
    label: "Entity Discoverability Scan",
    description:
      "Scan any entity set (Vetta marketplace repo with .vetta/marketplace.source.json, tracked sites/brands, and saved custom entities) to answer: can this agent / skill / plugin / MCP / site be found by a keyword like 'mcp', 'geo', or 'skill'? Also queries the real Vetta Abilities catalog (ctx.abilities.list) for the host's own search result with matchedFields — the host search only matches slug, name, description and tags (keywords/aliases never participate). Evaluates keyword coverage across name, aliases, description, tags and docs, checks readiness for Vetta marketplace, skill picker, web search, AI answers, MCP registry and package registries, and returns placement tips for missing keywords.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Target search keyword or intent, e.g. 'mcp', 'geo', 'skill', '蜂巢'.",
        },
        keywords: {
          type: "array",
          items: { type: "string" },
          description: "Optional multiple target keywords. Overrides query when both provided.",
        },
        rootPath: {
          type: "string",
          description:
            "Workspace root containing .vetta/marketplace.source.json. Defaults to the active site's bound repo or the first known Vetta project.",
        },
        includeTracked: {
          type: "boolean",
          description: "Include tracked sites and brands as entities (default true).",
        },
        includeSaved: {
          type: "boolean",
          description: "Include saved custom entities (default true).",
        },
        includeCatalog: {
          type: "boolean",
          description: "Query the host Abilities catalog (ctx.abilities.list) for the real search result (default true).",
        },
      },
      additionalProperties: false,
    },
    timeoutMs: 30_000,
    scope_use: ["conversation", "project", "automation", "im-claw"],
    handler: async ({ trigger: { input } }) => {
      await store.ensureLoaded();
      const result = await runDiscoverabilityScan(ctx, store, {
        query: input?.query,
        keywords: input?.keywords,
        rootPath: input?.rootPath,
        includeTracked: input?.includeTracked,
        includeSaved: input?.includeSaved,
        includeCatalog: input?.includeCatalog,
      });

      return {
        ok: true,
        toolKind: "discoverability",
        rootPath: result.rootPath,
        marketplaceScanned: result.marketplaceScanned,
        keywords: result.keywords,
        scannedCount: result.scannedCount,
        findableCount: result.findableCount,
        missingCount: result.missingCount,
        hostCatalog: result.catalog
          ? {
              query: result.catalog.query,
              total: result.catalog.total,
              note: "Host Abilities search matches slug/name/description/tags only; keywords and aliases never participate; results follow the current UI language.",
              items: result.catalog.items.slice(0, 30).map((item) => ({
                id: item.id,
                type: item.type,
                slug: item.slug,
                name: item.name,
                source: item.source,
                installed: item.installed,
                version: item.version,
                matchedFields: item.matchedFields,
              })),
            }
          : null,
        results: result.rows.slice(0, 30).map((row) => ({
          entityId: row.entityId,
          kind: row.kind,
          name: row.name,
          source: row.source,
          sourcePath: row.sourcePath,
          score: row.audit.scores.total,
          matched: row.matched,
          matchedKeywords: row.matchedKeywords,
          docsOnlyKeywords: row.docsOnlyKeywords,
          missingKeywords: row.missingKeywords,
          catalogMatchedFields: row.catalogHit?.matchedFields,
          placementPlan: row.audit.placementPlan,
        })),
        gaps: result.rows
          .filter((row) => row.missingKeywords.length > 0 || row.docsOnlyKeywords.length > 0)
          .slice(0, 20)
          .map((row) => ({
            entityId: row.entityId,
            name: row.name,
            kind: row.kind,
            missingKeywords: row.missingKeywords,
            docsOnlyKeywords: row.docsOnlyKeywords,
            placementPlan: row.audit.placementPlan,
          })),
      };
    },
  });
}
