import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import type { ObservatoryStore } from "../domain/observatory-store";
import type { CompetitorEntity } from "../domain/observatory-types";

interface ManageGeoPromptsInput {
  action: "list" | "add_prompts" | "remove_prompt" | "set_competitors";
  brandNameOrId?: string;
  prompts?: Array<{
    cluster: string;
    text: string;
    locale?: string;
    intent?: "informational" | "commercial" | "comparison" | "navigational";
  }>;
  promptId?: string;
  competitors?: Array<{ name: string; domains?: string[]; aliases?: string[] }>;
}

export function registerManageGeoPromptsTool(ctx: PluginContext, store: ObservatoryStore): Disposable {
  return ctx.agent.registerTool<ManageGeoPromptsInput>({
    id: "seo-manage-geo-prompts",
    name: "seo_manage_geo_prompts",
    label: "Manage Brand GEO Prompts & Competitors",
    description:
      "List, bulk-add, or remove brand GEO visibility probe prompts and update tracked competitors. Ideal for automatically drafting buyer prompts and competitors for a user's brand.",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list", "add_prompts", "remove_prompt", "set_competitors"],
        },
        brandNameOrId: { type: "string", description: "Brand ID or name; defaults to active brand." },
        prompts: {
          type: "array",
          items: {
            type: "object",
            properties: {
              cluster: { type: "string" },
              text: { type: "string" },
              locale: { type: "string" },
              intent: { type: "string", enum: ["informational", "commercial", "comparison", "navigational"] },
            },
            required: ["cluster", "text"],
          },
        },
        promptId: { type: "string", description: "Prompt ID to remove." },
        competitors: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              domains: { type: "array", items: { type: "string" } },
              aliases: { type: "array", items: { type: "string" } },
            },
            required: ["name"],
          },
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
    timeoutMs: 20_000,
    scope_use: ["conversation", "project", "automation"],
    handler: async ({ trigger: { input } }) => {
      await store.ensureLoaded();
      const state = store.getState();
      const brand =
        (input.brandNameOrId
          ? state.brands.find(
              (b) => b.id === input.brandNameOrId || b.name.toLowerCase() === input.brandNameOrId!.toLowerCase(),
            )
          : store.getActiveBrand()) ?? null;

      if (!brand) {
        return { ok: false, error: "No brand found. Add a site or brand first." };
      }

      if (input.action === "list") {
        return {
          ok: true,
          toolKind: "config",
          brand: { id: brand.id, name: brand.name, aliases: brand.aliases },
          competitors: brand.competitors,
          prompts: brand.prompts,
        };
      }

      if (input.action === "add_prompts") {
        const items = input.prompts ?? [];
        if (items.length === 0) return { ok: false, error: "Provide at least one prompt in prompts[]." };
        const added = [];
        for (const p of items) {
          added.push(
            await store.addBrandPrompt(brand.id, {
              cluster: p.cluster.trim() || "General",
              text: p.text.trim(),
              locale: p.locale?.trim() || brand.defaultLocale || "zh",
              intent: p.intent ?? "commercial",
            }),
          );
        }
        return { ok: true, toolKind: "config", brandId: brand.id, addedCount: added.length, added };
      }

      if (input.action === "remove_prompt") {
        if (!input.promptId) return { ok: false, error: "promptId is required." };
        await store.removeBrandPrompt(brand.id, input.promptId);
        return { ok: true, toolKind: "config", brandId: brand.id, removedPromptId: input.promptId };
      }

      if (input.action === "set_competitors") {
        const competitors: CompetitorEntity[] = (input.competitors ?? []).map((c, idx) => ({
          id: `comp-${Date.now()}-${idx}`,
          name: c.name.trim(),
          domains: c.domains ?? [],
          aliases: c.aliases ?? [],
        }));
        await store.updateBrandCompetitors(brand.id, competitors);
        return { ok: true, toolKind: "config", brandId: brand.id, competitorsCount: competitors.length, competitors };
      }

      return { ok: false, error: `Unknown action: ${String(input.action)}` };
    },
  });
}
