import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import type { ObservatoryStore } from "../domain/observatory-store";
import { buildConsoleDeepLinks } from "../services/baidu-provider";
import { listCliStatuses } from "../services/cli-provider-service";

interface RecordBaiduSnapshotInput {
  action: "record" | "get_console_links";
  siteIdOrUrl?: string;
  source?: "browser-capture" | "manual";
  indexVolume?: number;
  clicks7d?: number;
  impressions7d?: number;
  crawlFrequency7d?: number;
  aiCitations7d?: number;
  siteQueryEstimate?: number;
  notes?: string;
  scanClis?: boolean;
}

export function registerRecordBaiduSnapshotTool(ctx: PluginContext, store: ObservatoryStore): Disposable {
  return ctx.agent.registerTool<RecordBaiduSnapshotInput>({
    id: "seo-record-baidu-snapshot",
    name: "seo_record_baidu_snapshot",
    label: "Baidu Snapshot & Console Links",
    description:
      "Save a user-triggered Baidu Search Resource Console / Baidu Index snapshot (indexVolume, clicks7d, impressions7d, aiCitations7d) or retrieve official Google/Bing/Baidu/Cloudflare/Trends console deep links and local CLI readiness status.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["record", "get_console_links"] },
        siteIdOrUrl: { type: "string", description: "Target site ID, domain, or URL. Defaults to active site." },
        source: { type: "string", enum: ["browser-capture", "manual"] },
        indexVolume: { type: "number" },
        clicks7d: { type: "number" },
        impressions7d: { type: "number" },
        crawlFrequency7d: { type: "number" },
        aiCitations7d: { type: "number" },
        siteQueryEstimate: { type: "number" },
        notes: { type: "string" },
        scanClis: { type: "boolean", description: "Set true with get_console_links to refresh host-managed CLI providers (lighthouse/wrangler) and native gcloud/curl status." },
      },
      required: ["action"],
      additionalProperties: false,
    },
    timeoutMs: 25_000,
    scope_use: ["conversation", "project"],
    handler: async ({ trigger: { input } }) => {
      await store.ensureLoaded();
      const site = store.findSiteByIdOrUrl(input.siteIdOrUrl);

      if (input.action === "get_console_links") {
        const domain = site?.domain ?? "example.com";
        const primaryUrl = site?.primaryUrl ?? "https://example.com";
        const links = buildConsoleDeepLinks(
          domain,
          primaryUrl,
          site?.connections.cloudflare?.accountId,
          site?.connections.cloudflare?.zoneId,
        );
        const cliStatuses = input.scanClis ? await listCliStatuses(ctx) : store.getState().cliStatuses;
        if (input.scanClis) {
          await store.saveCliStatuses(cliStatuses);
        }
        return {
          ok: true,
          toolKind: "config",
          site: site ? { id: site.id, domain: site.domain, primaryUrl: site.primaryUrl } : null,
          consoleLinks: links,
          cliStatuses,
        };
      }

      if (!site) {
        return { ok: false, error: "No matching site found to save Baidu snapshot." };
      }

      const snap = {
        capturedAt: new Date().toISOString(),
        source: input.source ?? ("browser-capture" as const),
        indexVolume: input.indexVolume,
        clicks7d: input.clicks7d,
        impressions7d: input.impressions7d,
        crawlFrequency7d: input.crawlFrequency7d,
        aiCitations7d: input.aiCitations7d,
        siteQueryEstimate: input.siteQueryEstimate,
        notes: input.notes,
      };
      await store.saveBaiduConsoleSnapshot(site.id, snap);
      return { ok: true, toolKind: "config", siteId: site.id, snapshot: snap };
    },
  });
}
