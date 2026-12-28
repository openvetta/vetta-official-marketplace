import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import type { ObservatoryStore } from "../domain/observatory-store";
import { runGeoVisibilityProbe } from "../services/geo-probe-service";

interface GeoProbeInput {
  brandNameOrId?: string;
  prompt?: string;
  cluster?: string;
  modelKey?: string;
}

export function registerGeoProbeTool(ctx: PluginContext, store: ObservatoryStore): Disposable {
  return ctx.agent.registerTool<GeoProbeInput>({
    id: "geo-probe-visibility",
    name: "geo_probe_visibility",
    label: "GEO AI Visibility Probe",
    description:
      "Probe how an AI model answers buyer/research prompts for a tracked brand, measuring brand mentions, competitor co-occurrence, sentiment, and HTTP-200 verified cited URLs. Results are non-deterministic model samples.",
    parameters: {
      type: "object",
      properties: {
        brandNameOrId: { type: "string", description: "Brand ID or name. Omit to use active brand." },
        prompt: { type: "string", description: "Optional single prompt to probe immediately; omit to run up to 3 saved brand prompts." },
        cluster: { type: "string", description: "Topic cluster label when passing an ad-hoc prompt." },
        modelKey: { type: "string", description: "Optional provider/modelKey; defaults to host default model." },
      },
      additionalProperties: false,
    },
    timeoutMs: 90_000,
    scope_use: ["conversation", "project", "automation"],
    handler: async ({ trigger: { input } }) => {
      await store.ensureLoaded();
      const state = store.getState();
      const brand =
        (input?.brandNameOrId
          ? state.brands.find(
              (b) => b.id === input.brandNameOrId || b.name.toLowerCase() === input.brandNameOrId!.toLowerCase(),
            )
          : store.getActiveBrand()) ?? null;

      if (!brand) {
        return { ok: false, error: "No brand found. Add a site or brand in SEO & GEO Observatory first." };
      }

      const brandSites = state.sites.filter((s) => s.brandId === brand.id);
      const targets = input?.prompt
        ? [
            {
              id: `adhoc-${Date.now()}`,
              cluster: input.cluster || "Ad-hoc",
              text: input.prompt,
              locale: brand.defaultLocale,
              intent: "commercial" as const,
              createdAt: new Date().toISOString(),
            },
          ]
        : brand.prompts.slice(0, 3);

      if (targets.length === 0) {
        return { ok: false, error: "No prompts saved for this brand. Pass a prompt argument or add prompts in GEO Probe Lab." };
      }

      const runs = [];
      for (const item of targets) {
        runs.push(await runGeoVisibilityProbe(ctx, brand, brandSites, item, input?.modelKey));
      }
      await store.appendGeoProbes(brand.id, runs);

      const mentionRate = Math.round((runs.filter((r) => r.brandMentioned).length / runs.length) * 100);
      return {
        ok: true,
        toolKind: "geo-probe",
        brand: { id: brand.id, name: brand.name },
        sampledCount: runs.length,
        mentionRatePercent: mentionRate,
        runs: runs.map((r) => ({
          prompt: r.promptText,
          modelKey: r.modelKey,
          brandMentioned: r.brandMentioned,
          mentionCount: r.mentionCount,
          sentiment: r.sentiment,
          competitorsMentioned: r.competitorsMentioned,
          verifiedCitations: r.citations.filter((c) => c.reachable),
          unverifiedCitations: r.citations.filter((c) => !c.reachable),
        })),
        caveat: "Non-deterministic LLM sampling; repeat across runs to establish trends.",
      };
    },
  });
}
