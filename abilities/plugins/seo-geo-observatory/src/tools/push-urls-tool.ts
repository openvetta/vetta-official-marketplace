import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import type { ObservatoryStore } from "../domain/observatory-store";
import type { PushChannel } from "../domain/observatory-types";
import { pushUrlsMultiChannel } from "../services/observatory-orchestrator";

interface PushUrlsInput {
  urls: string[];
  channels: PushChannel[];
  siteIdOrUrl?: string;
}

export function registerPushUrlsTool(ctx: PluginContext, store: ObservatoryStore): Disposable {
  return ctx.agent.registerTool<PushUrlsInput>({
    id: "seo-push-urls",
    name: "seo_push_urls",
    label: "Multi-Channel URL Push",
    description:
      "Submit URLs to IndexNow (Bing/Yandex/Naver/Seznam), Bing Webmaster SubmitUrlBatch, Baidu Normal Push (data.zz.baidu.com), or Google Search Console Sitemap submission. Always reports per-channel status and remaining quota. Only invoke when the user explicitly requests pushing/submitting URLs.",
    parameters: {
      type: "object",
      properties: {
        urls: {
          type: "array",
          items: { type: "string" },
          description: "List of canonical http(s) URLs to submit.",
        },
        channels: {
          type: "array",
          items: { type: "string", enum: ["indexnow", "bing-submit", "baidu-urls", "gsc-sitemap"] },
          description: "Target submission channels.",
        },
        siteIdOrUrl: { type: "string", description: "Optional site ID or domain." },
      },
      required: ["urls", "channels"],
      additionalProperties: false,
    },
    timeoutMs: 35_000,
    scope_use: ["conversation", "project"],
    handler: async ({ trigger: { input } }) => {
      await store.ensureLoaded();
      const site = store.findSiteByIdOrUrl(input?.siteIdOrUrl ?? input?.urls?.[0]);
      if (!site) return { ok: false, error: "No matching tracked site found." };
      const records = await pushUrlsMultiChannel(ctx, store, site, input.urls ?? [], input.channels ?? []);
      return {
        ok: records.some((r) => r.status === "ok" || r.status === "partial"),
        toolKind: "push",
        site: { id: site.id, domain: site.domain },
        records,
      };
    },
  });
}
