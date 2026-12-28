import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import type { ObservatoryStore } from "../domain/observatory-store";
import { refreshSiteObservatory } from "../services/observatory-orchestrator";

interface OverviewInput {
  siteIdOrUrl?: string;
  refresh?: boolean;
  rangeDays?: number;
}

export function registerObservatoryOverviewTool(ctx: PluginContext, store: ObservatoryStore): Disposable {
  return ctx.agent.registerTool<OverviewInput>({
    id: "seo-observatory-overview",
    name: "seo_observatory_overview",
    label: "SEO & GEO Observatory Overview",
    description:
      "List tracked brands/sites or return the unified Google/Bing/Baidu/Cloudflare/CWV observatory snapshot, alerts, and quota status for a site. Optionally refreshes live provider APIs.",
    parameters: {
      type: "object",
      properties: {
        siteIdOrUrl: {
          type: "string",
          description: "Site ID, domain, or URL. Omit to inspect the active site and list all tracked sites.",
        },
        refresh: {
          type: "boolean",
          description: "Set true to fetch fresh data from connected APIs before returning.",
        },
        rangeDays: {
          type: "number",
          description: "Days window for Search Console analytics (default 28).",
        },
      },
      additionalProperties: false,
    },
    timeoutMs: 45_000,
    scope_use: ["conversation", "project", "automation", "im-claw"],
    handler: async ({ trigger: { input } }) => {
      await store.ensureLoaded();
      const state = store.getState();
      const site = store.findSiteByIdOrUrl(input?.siteIdOrUrl);

      if (!site) {
        return {
          ok: true,
          toolKind: "overview",
          brandsCount: state.brands.length,
          sitesCount: state.sites.length,
          sites: state.sites.map((s) => ({ id: s.id, name: s.name, url: s.primaryUrl, domain: s.domain })),
          message: "No site selected or matched. Add a site in SEO & GEO Observatory or pass a URL to seo_audit_site.",
        };
      }

      const snapshot = input?.refresh
        ? await refreshSiteObservatory(ctx, store, site, { rangeDays: input?.rangeDays ?? 28 })
        : store.getState().snapshots[site.id];
      const latestAudit = store.getState().auditRuns[site.id]?.[0];

      return {
        ok: true,
        toolKind: "overview",
        site: { id: site.id, name: site.name, url: site.primaryUrl, domain: site.domain, repoPath: site.repoBinding?.rootPath },
        trackedSitesCount: state.sites.length,
        healthScore: snapshot?.healthScore ?? null,
        latestAudit: latestAudit
          ? {
              finishedAt: latestAudit.finishedAt,
              seoScore: latestAudit.seoScore,
              geoScore: latestAudit.geoScore,
              hasBlocker: latestAudit.hasBlocker,
            }
          : null,
        google: snapshot?.google
          ? {
              totals: snapshot.google.totals,
              sitemapsCount: snapshot.google.sitemaps.length,
              topQueries: snapshot.google.topQueries.slice(0, 5),
              error: snapshot.google.error,
            }
          : null,
        bing: snapshot?.bing
          ? {
              totals: snapshot.bing.totals,
              submissionQuota: snapshot.bing.submissionQuota,
              indexNow: snapshot.bing.indexNow,
              error: snapshot.bing.error,
            }
          : null,
        baidu: snapshot?.baidu ?? null,
        cloudflare: snapshot?.cloudflare
          ? {
              totalBotRequests: snapshot.cloudflare.totalBotRequests,
              searchBotRequests: snapshot.cloudflare.searchBotRequests,
              aiSearchBotRequests: snapshot.cloudflare.aiSearchBotRequests,
              aiTrainingBotRequests: snapshot.cloudflare.aiTrainingBotRequests,
              errorRate: snapshot.cloudflare.errorRate,
              error: snapshot.cloudflare.error,
            }
          : null,
        performance: snapshot?.performance ?? null,
        alerts: snapshot?.alerts ?? [],
        quotas: snapshot?.quotas ?? [],
      };
    },
  });
}
