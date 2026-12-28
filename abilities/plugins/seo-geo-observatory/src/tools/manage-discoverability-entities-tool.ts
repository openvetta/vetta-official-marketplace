import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import type { DiscoverableEntity, DiscoverableEntityKind } from "../domain/discoverability-types";
import type { ObservatoryStore } from "../domain/observatory-store";

interface ManageEntitiesInput {
  action: "list" | "upsert" | "delete";
  entityId?: string;
  kind?: DiscoverableEntityKind;
  name?: string;
  description?: string;
  aliases?: string[];
  keywords?: string[];
  tags?: string[];
  category?: string;
  canonicalUrl?: string;
  docsText?: string;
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

export function registerManageDiscoverabilityEntitiesTool(ctx: PluginContext, store: ObservatoryStore): Disposable {
  return ctx.agent.registerTool<ManageEntitiesInput>({
    id: "seo-manage-discoverability-entities",
    name: "seo_manage_discoverability_entities",
    label: "Manage Discoverable Entities",
    description:
      "List, save (upsert), or delete custom DiscoverableEntity records (agents, skills, plugins, MCP servers, packages, etc.). Saved entities are included automatically in seo_scan_discoverability and can be audited with seo_audit_entity_discoverability.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "upsert", "delete"] },
        entityId: { type: "string", description: "Entity ID (required for delete; optional for updating an existing entity)." },
        kind: {
          type: "string",
          enum: ["site", "brand", "agent", "skill", "plugin", "mcp", "bundle", "package", "doc", "profile", "custom"],
        },
        name: { type: "string" },
        description: { type: "string" },
        aliases: { type: "array", items: { type: "string" } },
        keywords: { type: "array", items: { type: "string" } },
        tags: { type: "array", items: { type: "string" } },
        category: { type: "string" },
        canonicalUrl: { type: "string" },
        docsText: { type: "string" },
      },
      required: ["action"],
      additionalProperties: false,
    },
    timeoutMs: 20_000,
    scope_use: ["conversation", "project", "automation"],
    handler: async ({ trigger: { input } }) => {
      await store.ensureLoaded();
      const state = store.getState();

      if (input.action === "list") {
        return { ok: true, toolKind: "discoverability", entities: state.entities ?? [], count: (state.entities ?? []).length };
      }

      if (input.action === "delete") {
        if (!input.entityId) return { ok: false, error: "entityId is required for delete." };
        await store.deleteEntity(input.entityId);
        return { ok: true, toolKind: "discoverability", deletedEntityId: input.entityId };
      }

      if (input.action === "upsert") {
        const existing = input.entityId ? state.entities.find((e) => e.id === input.entityId) : undefined;
        const name = (input.name?.trim() || existing?.name || "").trim();
        if (!name) return { ok: false, error: "name is required for upsert." };
        const kind = input.kind ?? existing?.kind ?? "custom";
        const entity: DiscoverableEntity = {
          id: existing?.id ?? input.entityId ?? `entity:${kind}:${slugifyName(name)}`,
          kind,
          name,
          description: input.description ?? existing?.description ?? "",
          aliases: input.aliases ?? existing?.aliases ?? [],
          keywords: input.keywords ?? existing?.keywords ?? [],
          tags: input.tags ?? existing?.tags ?? [],
          category: input.category ?? existing?.category,
          canonicalUrl: input.canonicalUrl ?? existing?.canonicalUrl,
          docsText: input.docsText ?? existing?.docsText,
          source: "manual",
          updatedAt: new Date().toISOString(),
        };
        const saved = await store.upsertEntity(entity);
        return { ok: true, toolKind: "discoverability", entity: saved };
      }

      return { ok: false, error: `Unsupported action: ${String(input.action)}` };
    },
  });
}
