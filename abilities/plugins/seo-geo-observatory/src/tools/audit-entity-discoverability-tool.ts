import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import { auditEntityDiscoverability } from "../domain/discoverability-engine";
import type { DiscoverableEntity, DiscoverableEntityKind } from "../domain/discoverability-types";
import type { ObservatoryStore } from "../domain/observatory-store";
import { buildEntityFromUrl, collectDiscoverabilityEntities } from "../services/entity-discovery-service";
import { fetchTextSafe } from "../services/safe-http-client";

interface AuditEntityInput {
  entityId?: string;
  entityName?: string;
  name?: string;
  kind?: DiscoverableEntityKind;
  description?: string;
  aliases?: string[];
  keywords?: string[];
  tags?: string[];
  category?: string;
  canonicalUrl?: string;
  url?: string;
  docsText?: string;
  rootPath?: string;
  save?: boolean;
}

function slugifyName(name: string): string {
  return (
    name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9\u4e00-\u9fff]+/gi, "-")
      .replace(/^-+|-+$/g, "") || String(Date.now())
  );
}

export function registerAuditEntityDiscoverabilityTool(ctx: PluginContext, store: ObservatoryStore): Disposable {
  return ctx.agent.registerTool<AuditEntityInput>({
    id: "seo-audit-entity-discoverability",
    name: "seo_audit_entity_discoverability",
    label: "Entity Discoverability Audit",
    description:
      "Audit a single entity (agent, skill, plugin, MCP, site, brand, package or custom) for discoverability: checks whether target keywords like 'mcp' appear in name/aliases/description/tags/docs, evaluates Vetta marketplace / skill picker / web search / AI answer / registry readiness, and returns a deterministic score with exact placement plan. Can resolve an entityId from seo_scan_discoverability, fetch a public URL, or audit ad-hoc metadata.",
    parameters: {
      type: "object",
      properties: {
        entityId: { type: "string", description: "Entity ID or name from a prior scan or saved entity." },
        entityName: { type: "string", description: "Alternate name field when not using entityId." },
        name: { type: "string", description: "Entity display name (for ad-hoc or URL override)." },
        kind: {
          type: "string",
          enum: ["site", "brand", "agent", "skill", "plugin", "mcp", "bundle", "package", "doc", "profile", "custom"],
        },
        description: { type: "string", description: "Short description searched by marketplace and search surfaces." },
        aliases: { type: "array", items: { type: "string" } },
        keywords: { type: "array", items: { type: "string" }, description: "Target search keywords to verify, e.g. ['mcp', 'geo']." },
        tags: { type: "array", items: { type: "string" } },
        category: { type: "string" },
        canonicalUrl: { type: "string" },
        url: { type: "string", description: "Optional public page URL to fetch and audit as a site entity." },
        docsText: { type: "string", description: "Optional docs/README/SKILL body text for deep coverage checks." },
        rootPath: { type: "string", description: "Workspace root to resolve entityId across marketplace entities." },
        save: { type: "boolean", description: "Set true to save this entity for future scans (manual source)." },
      },
      additionalProperties: false,
    },
    timeoutMs: 40_000,
    scope_use: ["conversation", "project", "automation", "im-claw"],
    handler: async ({ trigger: { input } }) => {
      await store.ensureLoaded();
      const explicitKeywords = (input?.keywords ?? []).map((k) => k.trim()).filter(Boolean);
      let entity: DiscoverableEntity | null = null;

      if (input?.entityId) {
        const collected = await collectDiscoverabilityEntities(ctx, store, { rootPath: input.rootPath });
        const needle = input.entityId.toLowerCase();
        entity =
          collected.entities.find(
            (e) => e.id.toLowerCase() === needle || e.name.toLowerCase() === needle,
          ) ?? null;
        if (!entity) {
          return {
            ok: false,
            error: `Entity not found: ${input.entityId}. Use seo_scan_discoverability first to list available entityIds.`,
          };
        }
        entity = {
          ...entity,
          kind: input.kind ?? entity.kind,
          name: input.name?.trim() || input.entityName?.trim() || entity.name,
          description: input.description !== undefined ? input.description : entity.description,
          aliases: input.aliases !== undefined ? input.aliases : entity.aliases,
          keywords: explicitKeywords.length > 0 ? explicitKeywords : entity.keywords,
          tags: input.tags !== undefined ? input.tags : entity.tags,
          category: input.category !== undefined ? input.category : entity.category,
          canonicalUrl: input.canonicalUrl !== undefined ? input.canonicalUrl : entity.canonicalUrl,
          docsText: input.docsText !== undefined ? input.docsText : entity.docsText,
        };
      } else if (input?.url) {
        let html = "";
        try {
          const res = await fetchTextSafe(ctx, input.url, undefined, 15_000);
          if (res.status >= 200 && res.status < 400) html = res.body;
        } catch {
          // proceed with zero HTML; user can still pass explicit metadata
        }
        entity = buildEntityFromUrl(input.url, html, {
          kind: input.kind,
          name: input.name ?? input.entityName,
          description: input.description,
          aliases: input.aliases,
          keywords: explicitKeywords,
          tags: input.tags,
          category: input.category,
          canonicalUrl: input.canonicalUrl,
        });
        if (input.docsText !== undefined) entity.docsText = input.docsText;
      } else {
        const name = (input?.name ?? input?.entityName ?? "").trim();
        if (!name) {
          return { ok: false, error: "Provide entityId, url, or name to audit discoverability." };
        }
        const kind = input?.kind ?? "custom";
        entity = {
          id: input?.entityId ?? `entity:${kind}:${slugifyName(name)}`,
          kind,
          name,
          description: input?.description?.trim() ?? "",
          aliases: input?.aliases ?? [],
          keywords: explicitKeywords,
          tags: input?.tags ?? [],
          category: input?.category,
          canonicalUrl: input?.canonicalUrl,
          docsText: input?.docsText,
          source: "manual",
          updatedAt: new Date().toISOString(),
        };
      }

      const audit = auditEntityDiscoverability(entity, {
        keywords: explicitKeywords.length > 0 ? explicitKeywords : undefined,
      });

      if (input?.save) {
        await store.upsertEntity(audit.entity);
      }

      return {
        ok: true,
        toolKind: "discoverability",
        entityId: audit.entity.id,
        kind: audit.entity.kind,
        name: audit.entity.name,
        score: audit.scores.total,
        scores: audit.scores,
        keywords: audit.keywords,
        keywordCoverage: audit.keywordCoverage,
        surfaceReadiness: audit.surfaceReadiness,
        findings: audit.findings,
        placementPlan: audit.placementPlan,
      };
    },
  });
}
