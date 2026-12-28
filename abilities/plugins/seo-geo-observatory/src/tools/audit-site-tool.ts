import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import { diffAuditRuns } from "../domain/audit-engine";
import type { ObservatoryStore } from "../domain/observatory-store";
import { runLiveSiteAudit } from "../services/safe-http-client";

interface AuditSiteInput {
  siteIdOrUrl?: string;
  probeEdgeBots?: boolean;
}

export function registerAuditSiteTool(ctx: PluginContext, store: ObservatoryStore): Disposable {
  return ctx.agent.registerTool<AuditSiteInput>({
    id: "seo-audit-site",
    name: "seo_audit_site",
    label: "SEO & GEO Site Audit",
    description:
      "Run a zero-config deterministic technical SEO and GEO audit on a tracked site or any public http(s) URL. Checks HTTP status/headers, robots.txt, 20 Search & AI crawlers, sitemap.xml, canonical, meta/OG, JSON-LD schema, llms.txt v2.1, citability structure, entity signals, and computes diff vs previous run.",
    parameters: {
      type: "object",
      properties: {
        siteIdOrUrl: {
          type: "string",
          description: "Tracked site ID, domain, or any public https:// URL. Omit to audit the currently active site.",
        },
        probeEdgeBots: {
          type: "boolean",
          description: "Whether to probe edge WAF responses using Search & AI bot User-Agents (default true).",
        },
      },
      additionalProperties: false,
    },
    timeoutMs: 45_000,
    scope_use: ["conversation", "project", "automation", "im-claw"],
    handler: async ({ trigger: { input } }) => {
      await store.ensureLoaded();
      let site = store.findSiteByIdOrUrl(input?.siteIdOrUrl);
      if (!site && input?.siteIdOrUrl) {
        const added = await store.addSite({ url: input.siteIdOrUrl });
        site = added.site;
      }
      if (!site) {
        return {
          ok: false,
          error: "No active site configured. Pass a public URL in siteIdOrUrl (e.g. https://example.com).",
        };
      }

      const previousRun = store.getState().auditRuns[site.id]?.[0];
      const run = await runLiveSiteAudit(ctx, site.id, site.primaryUrl, {
        probeEdgeBots: input?.probeEdgeBots !== false,
      });
      await store.recordAuditRun(run);
      const diff = previousRun ? diffAuditRuns(previousRun, run) : null;

      return {
        ok: true,
        toolKind: "audit",
        site: { id: site.id, name: site.name, url: site.primaryUrl, domain: site.domain },
        seoScore: run.seoScore,
        geoScore: run.geoScore,
        hasBlocker: run.hasBlocker,
        durationMs: run.durationMs,
        blockedSearchBots: run.crawlerMatrix
          .filter((c) => (c.category === "search" || c.category === "ai-search") && c.effectiveState !== "allowed")
          .map((c) => ({ token: c.token, state: c.effectiveState, rule: c.matchedRule })),
        blockedTrainingBots: run.crawlerMatrix
          .filter((c) => c.category === "ai-training" && c.effectiveState !== "allowed")
          .map((c) => c.token),
        llmsTxt: {
          exists: run.llmsTxt.exists,
          linkCount: run.llmsTxt.linkCount,
          issues: run.llmsTxt.issues,
        },
        diff: diff
          ? {
              seoScoreDelta: diff.seoScoreDelta,
              geoScoreDelta: diff.geoScoreDelta,
              newCount: diff.newFindings.length,
              fixedCount: diff.fixedFindings.length,
              persistingCount: diff.persistingFindings.length,
            }
          : null,
        topFindings: run.findings
          .filter((f) => f.status === "fail" || f.status === "warn")
          .slice(0, 10)
          .map((f) => ({
            checkId: f.checkId,
            domain: f.domain,
            severity: f.severity,
            status: f.status,
            confidence: f.confidence,
            title: f.title,
            evidence: f.evidence,
            fixSummary: f.fixSummary,
            verifyCriterion: f.verifyCriterion,
          })),
        caveat: "Deterministic score reflects verifiable crawlability & structure; it does not predict search ranking.",
      };
    },
  });
}
