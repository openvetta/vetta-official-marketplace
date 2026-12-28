import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import type { ObservatoryStore } from "../domain/observatory-store";
import { auditLocalRepoSeo } from "../services/repo-audit-service";

interface RepoCheckInput {
  rootPath?: string;
  siteId?: string;
}

export function registerRepoCheckTool(ctx: PluginContext, store: ObservatoryStore): Disposable {
  return ctx.agent.registerTool<RepoCheckInput>({
    id: "seo-check-local-repo",
    name: "seo_check_local_repo",
    label: "Local Repository SEO & GEO Check",
    description:
      "Read-only scan of a local codebase (bound site repo or current session cwd) to verify robots.txt, sitemap, llms.txt, IndexNow key files, JSON-LD templates, meta config, and accidental hardcoded noindex.",
    parameters: {
      type: "object",
      properties: {
        rootPath: { type: "string", description: "Absolute repository directory path; defaults to active site's bound repo or current session cwd." },
        siteId: { type: "string", description: "Optional site ID to save the repo report against." },
      },
      additionalProperties: false,
    },
    timeoutMs: 30_000,
    scope_use: ["conversation", "project"],
    handler: async ({ trigger: { input }, session }) => {
      await store.ensureLoaded();
      const site = input?.siteId ? store.findSiteByIdOrUrl(input.siteId) : store.findSiteForCwd(session.cwd) ?? store.getActiveSite();
      const rootPath = input?.rootPath || site?.repoBinding?.rootPath || session.cwd;
      if (!rootPath) {
        return { ok: false, error: "No local repository path provided or bound to the active site." };
      }
      const report = await auditLocalRepoSeo(ctx, rootPath);
      if (site) {
        await store.saveRepoReport(site.id, report);
      }
      return { ok: true, toolKind: "repo-check", siteId: site?.id, ...report };
    },
  });
}
