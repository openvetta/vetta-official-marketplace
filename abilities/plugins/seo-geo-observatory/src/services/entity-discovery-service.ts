import type { PluginAbilityInfo, PluginAbilitySearchField, PluginContext } from "@vetta-org/plugin-sdk";
import type { ObservatoryStore } from "../domain/observatory-store";
import type {
  DiscoverableEntity,
  DiscoverableEntityKind,
  EntityDiscoverabilityAudit,
} from "../domain/discoverability-types";
import { auditEntityDiscoverability, deriveDefaultKeywords } from "../domain/discoverability-engine";
import type { AuditRun, BrandProfile, SiteProfile } from "../domain/observatory-types";

function joinPath(root: string, rel: string): string {
  return `${root.replace(/[\\/]+$/, "")}/${rel.replace(/^\/+/, "").replace(/\\/g, "/")}`;
}

function capText(text: string, max = 12000): string {
  return text.length > max ? text.slice(0, max) : text;
}

async function readTextFile(ctx: PluginContext, absPath: string): Promise<string | null> {
  if (!ctx.permissions.has("fs.read")) return null;
  try {
    const res = await ctx.fs.readFile(absPath);
    return res.content;
  } catch {
    return null;
  }
}

async function readJsonFile(ctx: PluginContext, absPath: string): Promise<Record<string, unknown> | null> {
  const text = await readTextFile(ctx, absPath);
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function resolveLocaleText(raw: unknown, localeMap: Record<string, unknown> | null): string {
  if (typeof raw !== "string") return "";
  const match = /^%([^%]+)%$/.exec(raw.trim());
  if (!match) return raw;
  const value = localeMap?.[match[1]];
  return typeof value === "string" ? value : raw;
}

function collectStrings(value: unknown, out: string[], depth = 0): void {
  if (depth > 6 || value === null || value === undefined) return;
  if (typeof value === "string") {
    if (value.trim()) out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out, depth + 1);
    return;
  }
  if (typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) collectStrings(v, out, depth + 1);
  }
}

function parseSkillMarkdown(markdown: string): { name?: string; description?: string; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(markdown);
  if (!match) return { body: markdown };
  const fm: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim().replace(/^["']|["']$/g, "");
    fm[key] = value;
  }
  return { name: fm.name, description: fm.description, body: markdown.slice(match[0].length) };
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

export interface AbilityCatalogItemSummary {
  id: string;
  type: PluginAbilityInfo["type"];
  slug: string;
  name: string;
  description: string;
  tags: string[];
  category: string;
  version: string;
  source: PluginAbilityInfo["source"];
  installed: boolean;
  enabled: boolean;
  matchedFields: readonly PluginAbilitySearchField[];
}

export interface AbilityCatalogSearchResult {
  query: string;
  total: number;
  items: AbilityCatalogItemSummary[];
}

/**
 * Search the user's real Abilities page (`ctx.abilities.list`). Matching and ordering are the
 * host's own search box; only slug / name / description / tags participate (never keywords or
 * aliases), and results follow the current interface language.
 */
export async function searchHostAbilityCatalog(
  ctx: PluginContext,
  query?: string,
  limit = 50,
): Promise<AbilityCatalogSearchResult | null> {
  if (!ctx.permissions.has("abilities.read") || typeof ctx.abilities?.list !== "function") return null;
  try {
    const trimmed = query?.trim() ?? "";
    const res = await ctx.abilities.list({ query: trimmed || undefined, limit });
    return {
      query: trimmed,
      total: res.total,
      items: res.items.map((item) => ({
        id: item.id,
        type: item.type,
        slug: item.slug,
        name: item.name,
        description: item.description,
        tags: [...item.tags],
        category: item.category,
        version: item.version,
        source: item.source,
        installed: item.installed,
        enabled: item.enabled,
        matchedFields: [...item.matchedFields],
      })),
    };
  } catch {
    return null;
  }
}

export interface MarketplaceScanResult {
  scanned: boolean;
  entities: DiscoverableEntity[];
}

/**
 * Scan a Vetta marketplace source repo (`<root>/.vetta/marketplace.source.json`)
 * and turn every ability (plugin / skill / mcp / bundle) into a DiscoverableEntity.
 */
export async function scanMarketplaceEntities(
  ctx: PluginContext,
  rootPath: string,
): Promise<MarketplaceScanResult> {
  const catalog = await readJsonFile(ctx, joinPath(rootPath, ".vetta/marketplace.source.json"));
  if (!catalog || !Array.isArray(catalog.abilities)) {
    return { scanned: false, entities: [] };
  }
  const repository = typeof catalog.repository === "string" ? catalog.repository.replace(/\/+$/, "") : "";
  const now = new Date().toISOString();
  const entities: DiscoverableEntity[] = [];

  for (const rawEntry of catalog.abilities) {
    if (!rawEntry || typeof rawEntry !== "object") continue;
    const entry = rawEntry as Record<string, any>;
    const type = String(entry.type ?? "custom");
    const slug = String(entry.slug ?? "").trim();
    if (!slug) continue;

    const kind = (["skill", "plugin", "mcp", "bundle"].includes(type) ? type : "custom") as DiscoverableEntityKind;
    const sourcePath = typeof entry.source?.path === "string" ? entry.source.path : "";
    const abilityDir = sourcePath ? joinPath(rootPath, sourcePath) : null;

    const docsChunks: string[] = [];
    let localeMap: Record<string, unknown> | null = null;
    let manifestName = "";
    let manifestDescription = "";
    const manifestTags: string[] = [];

    if (abilityDir) {
      const ability = await readJsonFile(ctx, joinPath(abilityDir, "ability.json"));
      if (ability?.detail && typeof ability.detail === "object") {
        const detail = ability.detail as Record<string, any>;
        if (typeof detail.path === "string") {
          const detailJson = await readJsonFile(ctx, joinPath(abilityDir, detail.path));
          if (detailJson) {
            const strings: string[] = [];
            collectStrings(detailJson, strings);
            docsChunks.push(...strings);
          }
        }
        const i18n = detail.i18n;
        if (i18n && typeof i18n === "object") {
          for (const loc of Object.values(i18n)) {
            if (loc && typeof loc === "object" && typeof (loc as Record<string, unknown>).path === "string") {
              const zhDetail = await readJsonFile(
                ctx,
                joinPath(abilityDir, String((loc as Record<string, unknown>).path)),
              );
              if (zhDetail) {
                const strings: string[] = [];
                collectStrings(zhDetail, strings);
                docsChunks.push(...strings);
              }
            }
          }
        }
      }

      if (type === "skill") {
        const md = await readTextFile(ctx, joinPath(abilityDir, "SKILL.md"));
        if (md) {
          const parsed = parseSkillMarkdown(md);
          if (parsed.description) manifestDescription = parsed.description;
          docsChunks.push(md);
        }
      } else if (type === "mcp") {
        const mcp = await readJsonFile(ctx, joinPath(abilityDir, "mcp.json"));
        if (mcp) {
          if (typeof mcp.description === "string" && mcp.description) manifestDescription = mcp.description;
          const strings: string[] = [];
          collectStrings(mcp, strings);
          docsChunks.push(...strings);
        }
      } else if (type === "plugin") {
        const plugin = await readJsonFile(ctx, joinPath(abilityDir, "plugin.json"));
        const enLocale = await readJsonFile(ctx, joinPath(abilityDir, "locales/en.json"));
        const zhLocale = await readJsonFile(ctx, joinPath(abilityDir, "locales/zh.json"));
        localeMap = enLocale;
        if (plugin) {
          manifestName = resolveLocaleText(plugin.name, enLocale);
          manifestDescription = resolveLocaleText(plugin.description, enLocale);
          for (const loc of [enLocale, zhLocale]) {
            if (loc) {
              const strings: string[] = [];
              collectStrings(loc, strings);
              docsChunks.push(...strings);
            }
          }
          const agent = plugin.agent as { skillPaths?: unknown } | undefined;
          const skillPaths = agent?.skillPaths;
          if (Array.isArray(skillPaths)) {
            for (const sp of skillPaths) {
              if (typeof sp !== "string") continue;
              const skillMd = await readTextFile(ctx, joinPath(abilityDir, `${sp}/SKILL.md`));
              if (skillMd) docsChunks.push(skillMd);
            }
          }
        }
        const pkg = await readJsonFile(ctx, joinPath(abilityDir, "package.json"));
        if (pkg) {
          if (typeof pkg.description === "string" && !manifestDescription) manifestDescription = pkg.description;
          if (Array.isArray(pkg.keywords)) {
            for (const k of pkg.keywords) if (typeof k === "string") manifestTags.push(k);
          }
        }
      }

      const readme = await readTextFile(ctx, joinPath(abilityDir, "README.md"));
      if (readme) docsChunks.push(readme);
    }

    const rawName = String(entry.name ?? "").trim();
    const name = (manifestName || rawName || slug).replace(/\s+/g, " ").trim();
    const description = (manifestDescription || String(entry.description ?? "").trim()).trim();
    const entryTags = Array.isArray(entry.tags)
      ? entry.tags.filter((t: unknown): t is string => typeof t === "string" && t.trim().length > 0)
      : [];
    const tags = Array.from(new Set([...entryTags, ...manifestTags].map((t) => t.trim()).filter(Boolean)));
    const zhName = entry.detail?.i18n?.zh?.name;
    const aliases = Array.from(
      new Set(
        [slug, typeof zhName === "string" ? zhName : "", rawName !== name ? rawName : ""]
          .map((a) => a.trim())
          .filter((a) => a.length > 0 && a !== name),
      ),
    );
    const canonicalUrl = repository && sourcePath ? `${repository}/tree/main/${sourcePath}` : undefined;

    entities.push({
      id: `vetta-market:${type}:${slug}`,
      kind,
      name,
      description,
      aliases,
      keywords: [],
      tags,
      category: typeof entry.category === "string" ? entry.category : undefined,
      canonicalUrl,
      docsText: capText(docsChunks.join("\n")),
      source: "vetta-marketplace",
      sourcePath: sourcePath || undefined,
      updatedAt: now,
    });
  }

  return { scanned: true, entities };
}

export function entityFromSite(site: SiteProfile, latestAudit?: AuditRun): DiscoverableEntity {
  const title = latestAudit?.page.title || site.name;
  const description = latestAudit?.page.metaDescription || "";
  const docsParts = latestAudit ? [title, ...latestAudit.page.h1List, description] : [title, site.primaryUrl];
  return {
    id: `site:${site.id}`,
    kind: "site",
    name: site.name,
    description,
    aliases: [site.domain, site.primaryUrl].filter(Boolean),
    keywords: [],
    tags: latestAudit?.page.jsonLdTypes ?? [],
    canonicalUrl: site.primaryUrl,
    docsText: docsParts.filter(Boolean).join("\n"),
    source: "site",
    sourcePath: site.repoBinding?.rootPath,
    updatedAt: new Date().toISOString(),
  };
}

export function entityFromBrand(brand: BrandProfile): DiscoverableEntity {
  return {
    id: `brand:${brand.id}`,
    kind: "brand",
    name: brand.name,
    description: brand.description ?? "",
    aliases: brand.aliases,
    keywords: [],
    tags: [],
    canonicalUrl: brand.sameAs[0],
    docsText: brand.description ?? "",
    source: "brand",
    updatedAt: new Date().toISOString(),
  };
}

export interface CollectEntitiesOptions {
  rootPath?: string;
  includeTracked?: boolean;
  includeSaved?: boolean;
}

export interface CollectedEntitiesResult {
  rootPath: string | null;
  marketplaceScanned: boolean;
  entities: DiscoverableEntity[];
}

export async function collectDiscoverabilityEntities(
  ctx: PluginContext,
  store: ObservatoryStore,
  options: CollectEntitiesOptions = {},
): Promise<CollectedEntitiesResult> {
  const state = store.getState();
  const activeSite = store.getActiveSite();
  const rootPath =
    options.rootPath?.trim() || activeSite?.repoBinding?.rootPath || store.getKnownProjects()[0]?.path || null;

  const byId = new Map<string, DiscoverableEntity>();
  let marketplaceScanned = false;

  if (rootPath) {
    const scan = await scanMarketplaceEntities(ctx, rootPath);
    marketplaceScanned = scan.scanned;
    for (const entity of scan.entities) byId.set(entity.id, entity);
  }

  if (options.includeTracked !== false) {
    for (const site of state.sites) {
      const entity = entityFromSite(site, state.auditRuns[site.id]?.[0]);
      if (!byId.has(entity.id)) byId.set(entity.id, entity);
    }
    for (const brand of state.brands) {
      const entity = entityFromBrand(brand);
      if (!byId.has(entity.id)) byId.set(entity.id, entity);
    }
  }

  if (options.includeSaved !== false) {
    for (const entity of state.entities ?? []) byId.set(entity.id, entity);
  }

  return { rootPath, marketplaceScanned, entities: [...byId.values()] };
}

export interface DiscoverabilityScanRow {
  entityId: string;
  kind: DiscoverableEntityKind;
  name: string;
  description: string;
  source: DiscoverableEntity["source"];
  sourcePath?: string;
  canonicalUrl?: string;
  audit: EntityDiscoverabilityAudit;
  matched: boolean;
  matchedKeywords: string[];
  docsOnlyKeywords: string[];
  missingKeywords: string[];
  /** Set when the entity also appears in the host's real Abilities search results. */
  catalogHit?: {
    matchedFields: readonly PluginAbilitySearchField[];
    installed: boolean;
    version: string;
  };
}

export interface DiscoverabilityScanResult {
  rootPath: string | null;
  marketplaceScanned: boolean;
  keywords: string[];
  scannedCount: number;
  findableCount: number;
  missingCount: number;
  rows: DiscoverabilityScanRow[];
  /** Live result from `ctx.abilities.list` — the host's own Abilities page search. */
  catalog: AbilityCatalogSearchResult | null;
}

export async function runDiscoverabilityScan(
  ctx: PluginContext,
  store: ObservatoryStore,
  options: CollectEntitiesOptions & { query?: string; keywords?: string[]; includeCatalog?: boolean } = {},
): Promise<DiscoverabilityScanResult> {
  const collected = await collectDiscoverabilityEntities(ctx, store, options);
  const explicitKeywords = Array.from(
    new Set(
      [...(options.query ? [options.query] : []), ...(options.keywords ?? [])]
        .map((k) => k.trim())
        .filter(Boolean),
    ),
  );
  const catalog = options.includeCatalog === false ? null : await searchHostAbilityCatalog(ctx, options.query);
  const catalogBySlug = new Map(catalog?.items.map((item) => [item.slug, item]) ?? []);

  const rows: DiscoverabilityScanRow[] = collected.entities.map((entity) => {
    const keywords = explicitKeywords.length > 0 ? explicitKeywords : deriveDefaultKeywords(entity);
    const audit = auditEntityDiscoverability(entity, { keywords });
    const matchedKeywords = audit.keywordCoverage.filter((k) => k.primaryHit).map((k) => k.keyword);
    const docsOnlyKeywords = audit.keywordCoverage.filter((k) => k.docsOnly).map((k) => k.keyword);
    const missingKeywords = audit.keywordCoverage.filter((k) => k.missing).map((k) => k.keyword);
    const slug = entity.source === "vetta-marketplace" ? entity.id.split(":").pop() : undefined;
    const catalogItem = slug ? catalogBySlug.get(slug) : undefined;
    return {
      entityId: entity.id,
      kind: entity.kind,
      name: entity.name,
      description: entity.description,
      source: entity.source,
      sourcePath: entity.sourcePath,
      canonicalUrl: entity.canonicalUrl,
      audit,
      matched: matchedKeywords.length > 0,
      matchedKeywords,
      docsOnlyKeywords,
      missingKeywords,
      ...(catalogItem
        ? {
            catalogHit: {
              matchedFields: catalogItem.matchedFields,
              installed: catalogItem.installed,
              version: catalogItem.version,
            },
          }
        : {}),
    };
  });

  rows.sort(
    (a, b) => Number(b.matched) - Number(a.matched) || b.audit.scores.total - a.audit.scores.total,
  );

  const findableCount = rows.filter((row) => row.matched).length;
  return {
    rootPath: collected.rootPath,
    marketplaceScanned: collected.marketplaceScanned,
    keywords: explicitKeywords,
    scannedCount: rows.length,
    findableCount,
    missingCount: rows.length - findableCount,
    rows,
    catalog,
  };
}

/** Turn a fetched web page into a DiscoverableEntity (used for URL-based discoverability audits). */
export function buildEntityFromUrl(
  url: string,
  html: string,
  overrides: Partial<DiscoverableEntity> & { name?: string } = {},
): DiscoverableEntity {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const metaMatch =
    /<meta[^>]+(?:name|property)=["'](?:description|og:description)["'][^>]+content=["']([^"']*)["']/i.exec(html) ??
    /<meta[^>]+content=["']([^"']*)["'][^>]+(?:name|property)=["'](?:description|og:description)["']/i.exec(html);

  const h1List = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => stripHtml(m[1])).filter(Boolean);
  const h2List = [...html.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)]
    .map((m) => stripHtml(m[1]))
    .filter(Boolean)
    .slice(0, 12);
  const bodyText = stripHtml(html);

  let hostname = url;
  let pathname = "";
  try {
    const parsed = new URL(url);
    hostname = parsed.hostname.replace(/^www\./, "");
    pathname = parsed.pathname === "/" ? "" : parsed.pathname;
  } catch {
    // keep fallback url
  }

  const title = titleMatch ? stripHtml(titleMatch[1]) : "";
  const name = overrides.name?.trim() || title || hostname;
  const description = overrides.description?.trim() || (metaMatch ? metaMatch[1].trim() : "") || h1List[0] || "";

  return {
    id: overrides.id ?? `url:${hostname}${pathname}`,
    kind: overrides.kind ?? "site",
    name,
    description,
    aliases: overrides.aliases ?? [hostname],
    keywords: overrides.keywords ?? [],
    tags: overrides.tags ?? [],
    category: overrides.category,
    canonicalUrl: overrides.canonicalUrl ?? url,
    docsText: overrides.docsText ?? capText([title, ...h1List, ...h2List, bodyText].filter(Boolean).join("\n"), 12000),
    source: "manual",
    updatedAt: new Date().toISOString(),
  };
}
