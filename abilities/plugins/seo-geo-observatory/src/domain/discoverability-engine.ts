import type {
  DiscoverableEntity,
  DiscoverabilitySurface,
  EntityDiscoverabilityAudit,
  EntityDiscoverabilityFinding,
  EntityDiscoverabilityScores,
  EntityKeywordPlacement,
  KeywordCoverageEntry,
  KeywordField,
  SurfaceReadiness,
} from "./discoverability-types";

const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/;

/** Keyword → canonical synonyms, including Chinese ↔ English pairs used across Vetta. */
const KEYWORD_SYNONYMS: Record<string, readonly string[]> = {
  mcp: ["mcp", "mcp server", "mcp servers", "mcp client", "mcp tool", "model context protocol"],
  skill: ["skill", "skills", "agent skill", "agent skills", "技能"],
  plugin: ["plugin", "plugins", "extension", "extensions", "addon", "add-on", "插件"],
  geo: ["geo", "generative engine optimization", "ai search", "answer engine optimization", "aeo", "生成式引擎优化"],
  seo: ["seo", "search engine optimization", "搜索引擎优化", "搜索优化"],
  agent: ["agent", "agents", "ai agent", "assistant", "智能体", "助手"],
  swarm: ["swarm", "swarm mode", "hive", "hive mode", "蜂巢", "蜂群", "蜂巢模式"],
  crawler: ["crawler", "crawlers", "crawl", "bot", "bots", "爬虫", "蜘蛛"],
  prompt: ["prompt", "prompts", "prompting", "提示词", "提示语"],
  baidu: ["baidu", "百度"],
  bing: ["bing", "必应"],
  google: ["google", "谷歌"],
  cloudflare: ["cloudflare", "cf"],
  website: ["website", "websites", "site", "web", "网站", "站点"],
  site: ["site", "sites", "website", "web", "站点", "网站"],
  search: ["search", "searching", "搜索", "检索"],
  index: ["index", "indexing", "indexed", "收录", "索引"],
  monitor: ["monitor", "monitoring", "observatory", "observe", "监控", "观测", "观测台"],
  marketplace: ["marketplace", "market", "catalog", "能力市场", "市场", "目录"],
  tool: ["tool", "tools", "工具"],
  workflow: ["workflow", "workflows", "流程", "工作流"],
  cli: ["cli", "command line", "command", "命令行", "终端"],
  api: ["api", "apis", "接口"],
  audit: ["audit", "inspection", "inspector", "体检", "审计", "检查"],
  visibility: ["visibility", "visible", "可见度", "可见性"],
};

const NAME_TYPE_SUFFIX_RE = /\b(?:mcp|skill|plugin|bundle)\b|技能|插件|套装/iu;

function normalizeKeyword(raw: string): string {
  return raw.trim().normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
}

function latinPlural(term: string): string[] {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(term) || term.endsWith("s")) return [];
  if (/[^aeiou]y$/.test(term)) return [`${term.slice(0, -1)}ies`];
  if (/(x|z|ch|sh)$/.test(term)) return [`${term}es`];
  return [`${term}s`];
}

/** Expand one keyword into canonical synonyms, Chinese/English pairs, hyphen and plural variants. */
export function expandKeywordVariants(keyword: string): string[] {
  const base = normalizeKeyword(keyword);
  if (!base) return [];

  const variants = new Set<string>([base]);
  for (const [key, synonyms] of Object.entries(KEYWORD_SYNONYMS)) {
    const group = [key, ...synonyms].map(normalizeKeyword);
    if (group.includes(base)) {
      for (const term of group) variants.add(term);
    }
  }

  for (const term of [...variants]) {
    if (term.includes(" ")) variants.add(term.replace(/\s+/g, "-"));
    if (term.includes("-")) variants.add(term.replace(/-/g, " "));
    for (const plural of latinPlural(term)) variants.add(plural);
  }

  return [...variants].slice(0, 32);
}

/** Case-insensitive term match: substring for CJK, word-boundary for latin. */
export function textContainsTerm(haystack: string, term: string): boolean {
  if (!haystack || !term) return false;
  const text = haystack.normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
  const needle = normalizeKeyword(term);
  if (!needle) return false;
  if (CJK_RE.test(needle)) {
    return text.includes(needle);
  }
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`);
  return re.test(text);
}

export function deriveDefaultKeywords(entity: DiscoverableEntity): string[] {
  const explicit = entity.keywords.map((k) => k.trim()).filter(Boolean);
  if (explicit.length > 0) return explicit.slice(0, 6);
  const tags = entity.tags.map((t) => t.trim()).filter(Boolean);
  if (tags.length > 0) return tags.slice(0, 3);
  return [entity.kind];
}

export function evaluateKeywordCoverage(
  entity: DiscoverableEntity,
  keywords: readonly string[],
): KeywordCoverageEntry[] {
  const fieldValues: Array<{ field: KeywordField; text: string }> = [
    { field: "name", text: entity.name },
    { field: "aliases", text: entity.aliases.join(" ") },
    { field: "description", text: entity.description },
    { field: "tags", text: entity.tags.join(" ") },
    { field: "docs", text: entity.docsText ?? "" },
  ];

  return keywords
    .map((raw) => raw.trim())
    .filter(Boolean)
    .map((keyword) => {
      const variants = expandKeywordVariants(keyword);
      const foundIn = new Set<KeywordField>();
      const matchedTerms = new Set<string>();

      for (const { field, text } of fieldValues) {
        for (const variant of variants) {
          if (textContainsTerm(text, variant)) {
            foundIn.add(field);
            matchedTerms.add(variant);
          }
        }
      }

      const found = [...foundIn];
      const primaryHit = found.some((f) => f !== "docs");
      const docsOnly = !primaryHit && found.includes("docs");
      return {
        keyword,
        variants,
        foundIn: found,
        matchedTerms: [...matchedTerms].slice(0, 6),
        primaryHit,
        docsOnly,
        missing: !primaryHit && !docsOnly,
      };
    });
}

export function buildSurfaceReadiness(entity: DiscoverableEntity): SurfaceReadiness[] {
  const desc = entity.description.trim();
  const docsLen = (entity.docsText ?? "").trim().length;
  const hasCanonical = Boolean(entity.canonicalUrl?.trim());
  const descOk = desc.length >= 30;
  const isCapabilityKind = ["skill", "plugin", "mcp", "bundle", "agent", "custom"].includes(entity.kind);
  const isMcp = entity.kind === "mcp";
  const isPackageLike =
    ["plugin", "package", "skill"].includes(entity.kind) ||
    /github\.com|npmjs\.com/i.test(entity.canonicalUrl ?? "");

  return [
    {
      surface: "web-search",
      applicable: entity.kind === "site" || hasCanonical,
      ready: hasCanonical && descOk,
      reason: !hasCanonical
        ? "No canonical URL"
        : !descOk
          ? "Description shorter than 30 chars"
          : "Canonical URL + description ready",
    },
    {
      surface: "ai-answer",
      applicable: true,
      ready: docsLen >= 200 && hasCanonical,
      reason: !hasCanonical
        ? "No canonical link for citation"
        : docsLen < 200
          ? "Docs text shorter than 200 chars"
          : "Docs + canonical ready for AI answers",
    },
    {
      surface: "vetta-marketplace",
      applicable: isCapabilityKind || entity.kind === "site" || entity.kind === "brand",
      ready: descOk && entity.tags.length >= 2,
      reason: !descOk
        ? "Description shorter than 30 chars"
        : entity.tags.length < 2
          ? "Fewer than 2 tags"
          : "Description + tags ready",
    },
    {
      surface: "vetta-skills",
      applicable: ["skill", "plugin", "mcp", "agent", "custom"].includes(entity.kind),
      ready: descOk && docsLen >= 80,
      reason: !descOk
        ? "Description shorter than 30 chars"
        : docsLen < 80
          ? "Skill/doc text shorter than 80 chars"
          : "Description + docs ready",
    },
    {
      surface: "mcp-registry",
      applicable: isMcp,
      ready: descOk && /server|http|stdio/i.test(`${desc}\n${entity.docsText ?? ""}`),
      reason: !descOk
        ? "Description shorter than 30 chars"
        : !/server|http|stdio/i.test(`${desc}\n${entity.docsText ?? ""}`)
          ? "No server/transport detail"
          : "MCP server details present",
    },
    {
      surface: "package-registry",
      applicable: isPackageLike,
      ready: hasCanonical && descOk,
      reason: !hasCanonical
        ? "No repository/package URL"
        : !descOk
          ? "Description shorter than 30 chars"
          : "Package metadata ready",
    },
  ];
}

function buildPlacementPlan(coverage: readonly KeywordCoverageEntry[]): EntityKeywordPlacement[] {
  return coverage
    .filter((entry) => !entry.primaryHit)
    .map((entry) => {
      const addTo: KeywordField[] = [];
      if (!entry.foundIn.includes("description")) addTo.push("description");
      if (!entry.foundIn.includes("tags")) addTo.push("tags");
      if (!entry.foundIn.includes("aliases")) addTo.push("aliases");
      if (!entry.foundIn.includes("docs")) addTo.push("docs");
      if (addTo.length === 0) addTo.push("description");
      return {
        keyword: entry.keyword,
        addTo,
        note: entry.docsOnly
          ? `"${entry.keyword}" only appears in docs; surface it in ${addTo.join(", ")} so search surfaces index it.`
          : `Add "${entry.keyword}" (and related synonyms) to ${addTo.join(", ")}.`,
      };
    });
}

export function auditEntityDiscoverability(
  entity: DiscoverableEntity,
  options?: { keywords?: readonly string[] },
): EntityDiscoverabilityAudit {
  const explicit = (options?.keywords ?? []).map((k) => k.trim()).filter(Boolean);
  const keywords = explicit.length > 0 ? explicit : deriveDefaultKeywords(entity);
  const keywordCoverage = evaluateKeywordCoverage(entity, keywords);
  const surfaceReadiness = buildSurfaceReadiness(entity);
  const placementPlan = buildPlacementPlan(keywordCoverage);

  const findings: EntityDiscoverabilityFinding[] = [];
  const desc = entity.description.trim();
  const docsLen = (entity.docsText ?? "").trim().length;
  const name = entity.name.trim();

  for (const entry of keywordCoverage) {
    if (entry.missing) {
      findings.push({
        code: "DISC-KEYWORD-MISSING",
        severity: "major",
        status: "fail",
        keyword: entry.keyword,
        title: `"${entry.keyword}" not found in metadata or docs`,
        detail: `Searched name, aliases, description, tags and docs — no variant matched.`,
        fix: `Add "${entry.keyword}" to description/tags/aliases (and docs).`,
      });
    } else if (entry.docsOnly) {
      findings.push({
        code: "DISC-KEYWORD-DOCS-ONLY",
        severity: "major",
        status: "warn",
        keyword: entry.keyword,
        title: `"${entry.keyword}" appears only in docs`,
        detail: `Docs matched but name/description/tags did not; marketplace, skill picker and search snippets won't surface it.`,
        fix: `Mention "${entry.keyword}" in description, tags and aliases.`,
      });
    }
  }

  if (!name) {
    findings.push({
      code: "DISC-NAME-MISSING",
      severity: "blocker",
      status: "fail",
      title: "Entity has no name",
      detail: "Discoverability requires a non-empty canonical name.",
      fix: "Provide a concise display name.",
    });
  } else if (NAME_TYPE_SUFFIX_RE.test(name)) {
    findings.push({
      code: "DISC-NAME-TYPE-SUFFIX",
      severity: "minor",
      status: "warn",
      title: "Display name contains a capability type suffix",
      detail: `Vetta marketplace naming rules keep display names free of "MCP / Skill / Plugin / Bundle / 技能 / 插件 / 套装"; keywords belong in description and tags.`,
      fix: "Remove the type suffix from the display name and keep the keyword in description + tags.",
    });
  }

  if (desc.length === 0) {
    findings.push({
      code: "DISC-DESCRIPTION-MISSING",
      severity: "major",
      status: "fail",
      title: "Missing description",
      detail: "Search cards and skill pickers have no summary to match against.",
      fix: "Write a 60–160 char description that states the value and includes the target keywords.",
    });
  } else if (desc.length < 30) {
    findings.push({
      code: "DISC-DESCRIPTION-THIN",
      severity: "major",
      status: "warn",
      title: `Description too short (${desc.length} chars)`,
      detail: "Short descriptions have little keyword surface and weak value signaling.",
      fix: "Expand description to at least 60 chars with target keywords and concrete value.",
    });
  }

  if (entity.tags.length < 2) {
    findings.push({
      code: "DISC-TAGS-THIN",
      severity: "minor",
      status: "warn",
      title: `Fewer than 2 tags (${entity.tags.length})`,
      detail: "Tags drive tag-based search and catalog filtering.",
      fix: "Add 3–6 specific tags including the target keywords.",
    });
  }

  if (entity.aliases.length === 0) {
    findings.push({
      code: "DISC-ALIAS-MISSING",
      severity: "minor",
      status: "warn",
      title: "No aliases or synonyms",
      detail: "Aliases capture alternate spellings, Chinese/English names, and old names.",
      fix: "Add aliases such as slugs, abbreviations, translated names and common synonyms.",
    });
  }

  if (!entity.canonicalUrl?.trim()) {
    findings.push({
      code: "DISC-CANONICAL-MISSING",
      severity: "minor",
      status: "warn",
      title: "No canonical URL",
      detail: "AI answers and citations need one authoritative link.",
      fix: "Set canonicalUrl (or docs/repo URL) for citation and web search.",
    });
  }

  if (docsLen < 200) {
    findings.push({
      code: "DISC-DOCS-THIN",
      severity: "minor",
      status: "warn",
      title: `Docs text short (${docsLen} chars)`,
      detail: "AI answers rely on deep docs/README/SKILL bodies to retrieve and cite an entity.",
      fix: "Add a README or skill docs section describing use cases with target keywords.",
    });
  }

  for (const surface of surfaceReadiness) {
    if (surface.applicable && !surface.ready) {
      findings.push({
        code: "DISC-SURFACE-NOT-READY",
        severity: "minor",
        status: "warn",
        surface: surface.surface,
        title: `Not ready for ${surface.surface}`,
        detail: surface.reason,
        fix: `Fix the missing metadata or docs for ${surface.surface}.`,
      });
    }
  }

  let coverageSum = 0;
  for (const entry of keywordCoverage) {
    coverageSum += entry.primaryHit ? 1 : entry.docsOnly ? 0.5 : 0;
  }
  const coverageScore = keywordCoverage.length > 0 ? Math.round((coverageSum / keywordCoverage.length) * 100) : 0;

  let metadataScore = 0;
  if (desc.length >= 60) metadataScore += 8;
  else if (desc.length >= 30) metadataScore += 5;
  else if (desc.length > 0) metadataScore += 2;
  if (entity.tags.length >= 3) metadataScore += 5;
  else if (entity.tags.length >= 1) metadataScore += 2;
  if (entity.aliases.length >= 1) metadataScore += 4;
  if (entity.category?.trim()) metadataScore += 3;

  const applicableSurfaces = surfaceReadiness.filter((s) => s.applicable);
  const surfacesScore =
    applicableSurfaces.length > 0
      ? Math.round((applicableSurfaces.filter((s) => s.ready).length / applicableSurfaces.length) * 20)
      : 0;

  let namingScore = 15;
  if (!name) namingScore = 0;
  else if (NAME_TYPE_SUFFIX_RE.test(name)) namingScore = 8;
  else if (name.length > 60) namingScore = 11;

  const scores: EntityDiscoverabilityScores = {
    coverageScore,
    metadataScore,
    surfacesScore,
    namingScore,
    total: Math.round(coverageScore * 0.45 + metadataScore + surfacesScore + namingScore),
  };

  return {
    entity,
    auditedAt: new Date().toISOString(),
    keywords,
    scores,
    keywordCoverage,
    surfaceReadiness,
    findings,
    placementPlan,
  };
}

/** Simulate whether a query surfaces a list of entities (ranked by match and discoverability score). */
export function simulateEntitySearch(
  entities: readonly DiscoverableEntity[],
  query: string,
): Array<{ entity: DiscoverableEntity; audit: EntityDiscoverabilityAudit; rank: number }> {
  const audits = entities.map((entity) => ({ entity, audit: auditEntityDiscoverability(entity, { keywords: [query] }) }));
  const sorted = audits.sort((a, b) => {
    const aPrimary = a.audit.keywordCoverage[0]?.primaryHit ? 1 : 0;
    const bPrimary = b.audit.keywordCoverage[0]?.primaryHit ? 1 : 0;
    if (aPrimary !== bPrimary) return bPrimary - aPrimary;
    return b.audit.scores.total - a.audit.scores.total;
  });
  return sorted.map((item, rank) => ({ ...item, rank: rank + 1 }));
}

export function summarizeAuditFinding(audit: EntityDiscoverabilityAudit): string {
  const issues = audit.findings.filter((f) => f.status !== "pass");
  if (issues.length === 0) return "Ready across checked surfaces.";
  return issues.map((f) => `${f.title} -> ${f.fix}`).join(" | ");
}
