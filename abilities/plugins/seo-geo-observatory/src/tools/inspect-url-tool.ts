import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import type { ObservatoryStore } from "../domain/observatory-store";
import { inspectUrlAcrossEngines } from "../services/observatory-orchestrator";

interface InspectUrlInput {
  url: string;
  siteIdOrUrl?: string;
}

export function registerInspectUrlTool(ctx: PluginContext, store: ObservatoryStore): Disposable {
  return ctx.agent.registerTool<InspectUrlInput>({
    id: "seo-inspect-url",
    name: "seo_inspect_url",
    label: "Cross-Engine URL Index Inspection",
    description:
      "Inspect a single URL across live HTTP headers, Google Search Console URL Inspection API (if connected), and Bing Webmaster GetUrlInfo (if connected).",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "Full https:// URL to inspect." },
        siteIdOrUrl: { type: "string", description: "Optional site ID/domain to pick credentials from." },
      },
      required: ["url"],
      additionalProperties: false,
    },
    timeoutMs: 30_000,
    scope_use: ["conversation", "project", "automation", "im-claw"],
    handler: async ({ trigger: { input } }) => {
      await store.ensureLoaded();
      if (!input?.url) return { ok: false, error: "url is required." };
      const site = store.findSiteByIdOrUrl(input.siteIdOrUrl ?? input.url);
      if (!site) {
        return { ok: false, error: "No matching tracked site found; add the site first or pass siteIdOrUrl." };
      }
      const result = await inspectUrlAcrossEngines(ctx, store, site, input.url);
      return { ok: true, toolKind: "inspect", site: { id: site.id, domain: site.domain }, ...result };
    },
  });
}
