import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import type { ObservatoryStore } from "../domain/observatory-store";
import type { CompetitorEntity } from "../domain/observatory-types";

interface ManageBrandsSitesInput {
  action:
    | "list"
    | "create_brand"
    | "update_brand"
    | "delete_brand"
    | "add_site"
    | "update_site"
    | "delete_site"
    | "select_site"
    | "list_workspace_projects";
  brandId?: string;
  siteId?: string;
  name?: string;
  url?: string;
  aliases?: string[];
  sameAs?: string[];
  description?: string;
  defaultLocale?: string;
  locales?: string[];
  repoPath?: string;
  repoGrantId?: string;
  clearRepoBinding?: boolean;
  competitors?: Array<{ name: string; domains?: string[]; aliases?: string[] }>;
}

export function registerManageBrandsSitesTool(ctx: PluginContext, store: ObservatoryStore): Disposable {
  return ctx.agent.registerTool<ManageBrandsSitesInput>({
    id: "seo-manage-brands-sites",
    name: "seo_manage_brands_sites",
    label: "Manage SEO & GEO Brands and Sites",
    description:
      "Full CRUD configuration for SEO & GEO Observatory brands, sites, active selection, and bound local Vetta workspace project directories. Use action='list' to inspect all brands, sites, connection readiness, and known local projects; use create_brand/update_brand/delete_brand or add_site/update_site/delete_site/select_site to modify them directly.",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "list",
            "create_brand",
            "update_brand",
            "delete_brand",
            "add_site",
            "update_site",
            "delete_site",
            "select_site",
            "list_workspace_projects",
          ],
          description: "Configuration operation to perform.",
        },
        brandId: { type: "string", description: "Brand ID for update_brand, delete_brand, or assigning a site's brand." },
        siteId: { type: "string", description: "Site ID (or domain/URL) for update_site, delete_site, or select_site." },
        name: { type: "string", description: "Display name for the brand or site." },
        url: { type: "string", description: "Primary public http(s) URL for add_site or update_site." },
        aliases: { type: "array", items: { type: "string" }, description: "Brand aliases / keywords." },
        sameAs: { type: "array", items: { type: "string" }, description: "Authoritative brand profile URLs (GitHub, X, Wikipedia, etc.)." },
        description: { type: "string", description: "Short brand description." },
        defaultLocale: { type: "string", description: "Default locale (e.g. zh, en)." },
        locales: { type: "array", items: { type: "string" }, description: "Site locales (e.g. ['zh', 'en'])." },
        repoPath: { type: "string", description: "Absolute local Vetta workspace directory to bind to the site (from ctx.projects or a ctx.fs.pickDirectory grant)." },
        repoGrantId: { type: "string", description: "Grant id returned by ctx.fs.pickDirectory for repoPath; enables persistent read access after restart." },
        clearRepoBinding: { type: "boolean", description: "Set true in update_site to unbind the local codebase directory." },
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
          description: "Brand competitors list.",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
    timeoutMs: 20_000,
    scope_use: ["conversation", "project", "automation"],
    handler: async ({ trigger: { input }, session }) => {
      await store.ensureLoaded();
      if (session?.cwd) {
        await store.recordKnownProject(session.cwd);
      }

      const action = input.action;
      if (action === "list" || action === "list_workspace_projects") {
        const state = store.getState();
        await store.refreshHostProjects();
        const projects = store.getKnownProjects();
        if (action === "list_workspace_projects") {
          return {
            ok: true,
            toolKind: "config",
            sessionCwd: session?.cwd ?? null,
            projects,
            spaces: store.getHostSpaces(),
          };
        }
        return {
          ok: true,
          toolKind: "config",
          activeBrandId: state.activeBrandId,
          activeSiteId: state.activeSiteId,
          brands: state.brands.map((b) => ({
            id: b.id,
            name: b.name,
            aliases: b.aliases,
            sameAs: b.sameAs,
            defaultLocale: b.defaultLocale,
            competitorsCount: b.competitors.length,
            promptsCount: b.prompts.length,
          })),
          sites: state.sites.map((s) => ({
            id: s.id,
            brandId: s.brandId,
            name: s.name,
            primaryUrl: s.primaryUrl,
            domain: s.domain,
            locales: s.locales,
            repoPath: s.repoBinding?.rootPath ?? null,
            repoGrantId: s.repoBinding?.grantId ?? null,
            connections: {
              google: Boolean(s.connections.google?.siteUrl),
              bing: Boolean(s.connections.bing?.hasApiKey || s.connections.bing?.indexNowKey),
              baidu: Boolean(s.connections.baidu?.hasPushToken),
              cloudflare: Boolean(s.connections.cloudflare?.zoneId && s.connections.cloudflare?.hasApiToken),
            },
          })),
          knownWorkspaceProjects: projects,
          sessionCwd: session?.cwd ?? null,
        };
      }

      if (action === "create_brand") {
        if (!input.name?.trim()) return { ok: false, error: "name is required for create_brand." };
        const brand = await store.createBrand({
          name: input.name,
          aliases: input.aliases,
          sameAs: input.sameAs,
          description: input.description,
          defaultLocale: input.defaultLocale,
          competitors: input.competitors,
        });
        return { ok: true, toolKind: "config", action, brand };
      }

      if (action === "update_brand") {
        const brand = input.brandId
          ? store.getState().brands.find((b) => b.id === input.brandId)
          : store.getActiveBrand();
        if (!brand) return { ok: false, error: "Target brand not found." };
        const competitors: CompetitorEntity[] | undefined = input.competitors?.map((c, idx) => ({
          id: `comp-${Date.now()}-${idx}`,
          name: c.name.trim(),
          domains: c.domains ?? [],
          aliases: c.aliases ?? [],
        }));
        const updated = await store.updateBrand(brand.id, {
          name: input.name,
          aliases: input.aliases,
          sameAs: input.sameAs,
          description: input.description,
          defaultLocale: input.defaultLocale,
          competitors,
        });
        return { ok: true, toolKind: "config", action, brand: updated };
      }

      if (action === "delete_brand") {
        if (!input.brandId) return { ok: false, error: "brandId is required for delete_brand." };
        await store.deleteBrand(input.brandId);
        return { ok: true, toolKind: "config", action, deletedBrandId: input.brandId };
      }

      if (action === "add_site") {
        if (!input.url?.trim()) return { ok: false, error: "url is required for add_site." };
        const added = await store.addSite({
          url: input.url,
          name: input.name,
          brandId: input.brandId ?? null,
          repoPath: input.repoPath,
          repoGrantId: input.repoGrantId,
          locales: input.locales,
        });
        if (input.repoPath) {
          await store.recordKnownProject(input.repoPath);
        }
        return { ok: true, toolKind: "config", action, brand: added.brand, site: added.site };
      }

      if (action === "update_site") {
        const target = store.findSiteByIdOrUrl(input.siteId);
        if (!target) return { ok: false, error: "Target site not found." };
        const updated = await store.updateSite(target.id, {
          name: input.name,
          url: input.url,
          brandId: input.brandId,
          locales: input.locales,
          repoPath: input.clearRepoBinding ? null : input.repoPath,
          repoGrantId: input.clearRepoBinding ? null : input.repoGrantId,
        });
        return { ok: true, toolKind: "config", action, site: updated };
      }

      if (action === "delete_site") {
        const target = store.findSiteByIdOrUrl(input.siteId);
        if (!target) return { ok: false, error: "Target site not found." };
        await store.deleteSite(target.id);
        return { ok: true, toolKind: "config", action, deletedSiteId: target.id };
      }

      if (action === "select_site") {
        const target = store.findSiteByIdOrUrl(input.siteId);
        if (!target) return { ok: false, error: "Target site not found." };
        await store.selectSite(target.id);
        return { ok: true, toolKind: "config", action, activeSite: target };
      }

      return { ok: false, error: `Unsupported action: ${String(action)}` };
    },
  });
}
