import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import type { ObservatoryStore } from "../domain/observatory-store";
import { fetchCloudflareCrawlerRadar } from "../services/cloudflare-provider";

interface CrawlerRadarInput {
  siteIdOrUrl?: string;
  windowHours?: number;
}

export function registerCrawlerRadarTool(ctx: PluginContext, store: ObservatoryStore): Disposable {
  return ctx.agent.registerTool<CrawlerRadarInput>({
    id: "seo-crawler-radar",
    name: "seo_crawler_radar",
    label: "Cloudflare Crawler & AI Bot Radar",
    description:
      "Query Cloudflare GraphQL Analytics and AI Audit robots for a connected site to inspect real Googlebot, Bingbot, Baiduspider, GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot, and Bytespider crawl counts, 4xx/5xx error rate, bandwidth, cache ratio, and top crawled paths.",
    parameters: {
      type: "object",
      properties: {
        siteIdOrUrl: { type: "string", description: "Site ID, domain, or URL. Omit for active site." },
        windowHours: { type: "number", description: "Lookback window in hours (24, 168, or 720; default 168)." },
      },
      additionalProperties: false,
    },
    timeoutMs: 30_000,
    scope_use: ["conversation", "project", "automation", "im-claw"],
    handler: async ({ trigger: { input } }) => {
      await store.ensureLoaded();
      const site = store.findSiteByIdOrUrl(input?.siteIdOrUrl);
      if (!site) return { ok: false, error: "No matching site found." };
      const cfConfig = site.connections.cloudflare;
      const token = await store.getSecret(site.id, "cloudflare.apiToken");
      if (!cfConfig?.zoneId || !token) {
        return {
          ok: false,
          error: `Cloudflare API Token or Zone ID not configured for ${site.domain}. Configure it in SEO & GEO Observatory -> Connections.`,
        };
      }

      const slice = await fetchCloudflareCrawlerRadar(ctx, cfConfig, token, input?.windowHours ?? 168);
      await store.saveObservatorySnapshot(site.id, { cloudflare: slice });
      return {
        ok: !slice.error,
        toolKind: "radar",
        site: { id: site.id, name: site.name, domain: site.domain },
        ...slice,
      };
    },
  });
}
