export type DiscoverableEntityKind =
  | "site"
  | "brand"
  | "agent"
  | "skill"
  | "plugin"
  | "mcp"
  | "bundle"
  | "package"
  | "doc"
  | "profile"
  | "custom";

export type DiscoverabilitySurface =
  | "web-search"
  | "ai-answer"
  | "vetta-marketplace"
  | "vetta-skills"
  | "mcp-registry"
  | "package-registry";

export type KeywordField = "name" | "aliases" | "description" | "tags" | "docs";

export type DiscoverableEntitySource = "manual" | "site" | "brand" | "vetta-marketplace";

/**
 * Any object that people or AI search for and should find:
 * a website, brand, agent, skill, plugin, MCP server, bundle, package...
 */
export interface DiscoverableEntity {
  id: string;
  kind: DiscoverableEntityKind;
  name: string;
  description: string;
  aliases: string[];
  /** Target search keywords this entity should be found for (e.g. ["mcp"]). */
  keywords: string[];
  tags: string[];
  category?: string;
  canonicalUrl?: string;
  /** Concatenated docs / README / SKILL.md / detail text used for coverage checks. */
  docsText?: string;
  source: DiscoverableEntitySource;
  sourcePath?: string;
  updatedAt: string;
}

export interface KeywordCoverageEntry {
  keyword: string;
  variants: string[];
  foundIn: KeywordField[];
  matchedTerms: string[];
  /** Found in name / aliases / description / tags (what search surfaces index). */
  primaryHit: boolean;
  /** Found only in deep docs, not in metadata. */
  docsOnly: boolean;
  missing: boolean;
}

export interface SurfaceReadiness {
  surface: DiscoverabilitySurface;
  applicable: boolean;
  ready: boolean;
  reason: string;
}

export interface EntityDiscoverabilityFinding {
  code: string;
  severity: "blocker" | "major" | "minor";
  status: "fail" | "warn" | "pass";
  title: string;
  detail: string;
  fix: string;
  keyword?: string;
  surface?: DiscoverabilitySurface;
}

export interface EntityDiscoverabilityScores {
  /** 0-45 weighted from keyword coverage. */
  coverageScore: number;
  /** 0-20 metadata quality. */
  metadataScore: number;
  /** 0-20 readiness across applicable discoverability surfaces. */
  surfacesScore: number;
  /** 0-15 naming rules. */
  namingScore: number;
  /** 0-100 total. */
  total: number;
}

export interface EntityKeywordPlacement {
  keyword: string;
  addTo: KeywordField[];
  note: string;
}

export interface EntityDiscoverabilityAudit {
  entity: DiscoverableEntity;
  auditedAt: string;
  keywords: string[];
  scores: EntityDiscoverabilityScores;
  keywordCoverage: KeywordCoverageEntry[];
  surfaceReadiness: SurfaceReadiness[];
  findings: EntityDiscoverabilityFinding[];
  placementPlan: EntityKeywordPlacement[];
}
