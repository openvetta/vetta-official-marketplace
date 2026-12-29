import type { DiscoverableEntity } from "./discoverability-types";
import type { ScheduleSettings } from "./schedule-settings";

export type Severity = "blocker" | "major" | "minor";
export type FindingStatus = "pass" | "warn" | "fail" | "info" | "skipped";
export type FindingConfidence = "confirmed" | "likely" | "hypothesis";
export type FindingDomain = "seo" | "geo";

export type CrawlerCategory = "search" | "ai-search" | "ai-training" | "ai-agent" | "other";
export type CrawlerAccessState = "allowed" | "blocked_by_robots" | "blocked_by_edge" | "unknown";

export interface CompetitorEntity {
  id: string;
  name: string;
  aliases: string[];
  domains: string[];
}

export interface GeoPromptItem {
  id: string;
  cluster: string;
  text: string;
  locale: string;
  intent: "informational" | "commercial" | "comparison" | "navigational";
  createdAt: string;
}

export interface BrandProfile {
  id: string;
  name: string;
  aliases: string[];
  sameAs: string[];
  description?: string;
  defaultLocale: string;
  competitors: CompetitorEntity[];
  prompts: GeoPromptItem[];
  createdAt: string;
  updatedAt: string;
}

export interface GoogleConnectionConfig {
  siteUrl: string;
  kind: "domain" | "url-prefix";
  authMode: "service-account" | "oauth-token" | "gcloud-adc" | "oauth";
  hasServiceAccount?: boolean;
  hasOAuthToken?: boolean;
  hasPsiApiKey?: boolean;
}

export interface BingConnectionConfig {
  siteUrl: string;
  hasApiKey?: boolean;
  indexNowKey?: string;
  indexNowKeyLocation?: string;
}

export interface BaiduConnectionConfig {
  site: string;
  hasPushToken?: boolean;
  fastCrawlEligible?: boolean;
}

export interface CloudflareConnectionConfig {
  accountId?: string;
  zoneId: string;
  zoneName?: string;
  hasApiToken?: boolean;
  hasBotManagement?: boolean;
}

export interface RepoBindingConfig {
  rootPath: string;
  /** Grant id returned by `ctx.fs.pickDirectory`; the user can revoke it on the plugin detail page. */
  grantId?: string;
  frameworkHint?: string;
  contentPaths?: string[];
}

export interface SiteConnections {
  google?: GoogleConnectionConfig;
  bing?: BingConnectionConfig;
  baidu?: BaiduConnectionConfig;
  cloudflare?: CloudflareConnectionConfig;
}

export interface SiteProfile {
  id: string;
  brandId: string;
  name: string;
  primaryUrl: string;
  domain: string;
  locales: string[];
  defaultLocale: string;
  connections: SiteConnections;
  repoBinding?: RepoBindingConfig;
  trackedUrls: string[];
  createdAt: string;
  updatedAt: string;
}

export interface AuditEvidence {
  url: string;
  statusCode?: number;
  header?: string;
  selector?: string;
  snippet?: string;
  measured?: Record<string, string | number | boolean | null>;
}

export interface AuditFinding {
  id: string;
  checkId: string;
  domain: FindingDomain;
  category: string;
  title: string;
  severity: Severity;
  status: FindingStatus;
  confidence: FindingConfidence;
  weight: number;
  deterministic: true;
  evidence: AuditEvidence;
  fixSummary: string;
  verifyCriterion: string;
}

export interface CrawlerMatrixEntry {
  token: string;
  vendor: string;
  category: CrawlerCategory;
  purpose: string;
  robotsState: "allowed" | "blocked" | "unspecified";
  edgeState: "allowed" | "blocked_by_edge" | "skipped";
  effectiveState: CrawlerAccessState;
  matchedRule?: string;
  edgeStatusCode?: number;
  note?: string;
}

export interface LlmsTxtReport {
  url: string;
  exists: boolean;
  statusCode: number;
  hasH1: boolean;
  hasSummaryBlockquote: boolean;
  sectionCount: number;
  linkCount: number;
  reachableSampleLinks: number;
  checkedSampleLinks: number;
  byteSize: number;
  llmsFullExists: boolean;
  markdownAlternateFound: boolean;
  issues: string[];
}

export interface PageAuditSummary {
  url: string;
  finalUrl: string;
  statusCode: number;
  redirectHops: number;
  title: string;
  metaDescription: string;
  canonical: string | null;
  metaRobots: string | null;
  xRobotsTag: string | null;
  h1List: string[];
  hreflangCount: number;
  ogComplete: boolean;
  jsonLdTypes: string[];
  sameAsLinks: string[];
  wordCount: number;
  htmlTextRatio: number;
  answerFirstDetected: boolean;
  faqCount: number;
  tableOrListCount: number;
  statCitationCount: number;
  hasAuthorSignal: boolean;
  hasDateSignal: boolean;
  imagesTotal: number;
  imagesMissingAlt: number;
  internalLinksCount: number;
}

export interface CategoryScore {
  category: string;
  domain: FindingDomain;
  score: number;
  weight: number;
  passed: number;
  warned: number;
  failed: number;
  skipped: number;
}

export interface AuditRun {
  id: string;
  siteId: string;
  url: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  seoScore: number;
  geoScore: number;
  hasBlocker: boolean;
  categoryScores: CategoryScore[];
  page: PageAuditSummary;
  robotsTxtFound: boolean;
  sitemapUrls: string[];
  sitemapValid: boolean;
  crawlerMatrix: CrawlerMatrixEntry[];
  llmsTxt: LlmsTxtReport;
  findings: AuditFinding[];
}

export interface AuditDiffSummary {
  previousRunId: string;
  currentRunId: string;
  seoScoreDelta: number;
  geoScoreDelta: number;
  newFindings: AuditFinding[];
  fixedFindings: AuditFinding[];
  persistingFindings: AuditFinding[];
}

export interface SourceStamp {
  block: string;
  source: "api" | "cli" | "browser-capture" | "cache" | "manual";
  capturedAt: string;
  stale?: boolean;
  note?: string;
}

export interface GoogleSearchRow {
  keys: string[];
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface GoogleUrlInspectionRecord {
  url: string;
  verdict: string;
  coverageState: string;
  robotsTxtState: string;
  indexingState: string;
  pageFetchState: string;
  lastCrawlTime?: string;
  googleCanonical?: string;
  userCanonical?: string;
  crawledAs?: string;
  inspectedAt: string;
}

export interface GoogleSitemapInfo {
  path: string;
  lastSubmitted?: string;
  lastDownloaded?: string;
  errors: number;
  warnings: number;
  isSitemapsIndex?: boolean;
  submittedUrls?: number;
}

export interface GoogleObservatorySlice {
  fetchedAt: string;
  rangeDays: number;
  totals: { clicks: number; impressions: number; ctr: number; position: number };
  byDate: Array<{ date: string; clicks: number; impressions: number; ctr: number; position: number }>;
  topQueries: GoogleSearchRow[];
  topPages: GoogleSearchRow[];
  sitemaps: GoogleSitemapInfo[];
  inspectedUrls: GoogleUrlInspectionRecord[];
  error?: string;
}

export interface BingObservatorySlice {
  fetchedAt: string;
  totals: { clicks: number; impressions: number };
  topQueries: Array<{ query: string; clicks: number; impressions: number; avgPosition?: number }>;
  topPages: Array<{ page: string; clicks: number; impressions: number }>;
  crawlStats: Array<{ date: string; crawledPages: number; crawlErrors: number; blockedByRobots?: number }>;
  submissionQuota?: { dailyQuota: number; monthlyQuota: number };
  indexNow?: { keyConfigured: boolean; keyFileVerified: boolean; checkedAt?: string; keyLocation?: string };
  error?: string;
}

export interface BaiduConsoleSnapshot {
  capturedAt: string;
  source: "browser-capture" | "manual";
  indexVolume?: number;
  clicks7d?: number;
  impressions7d?: number;
  crawlFrequency7d?: number;
  aiCitations7d?: number;
  siteQueryEstimate?: number;
  notes?: string;
}

export interface BaiduObservatorySlice {
  fetchedAt: string;
  pushConfigured: boolean;
  lastRemain?: number;
  lastSuccess?: number;
  fastCrawlEligible?: boolean;
  consoleSnapshot?: BaiduConsoleSnapshot;
  error?: string;
}

export interface CloudflareCrawlerSeries {
  crawler: string;
  vendor: string;
  category: CrawlerCategory;
  requests: number;
  bytes: number;
  status2xx: number;
  status3xx: number;
  status4xx: number;
  status5xx: number;
  cacheHitRatio: number;
}

export interface CloudflareObservatorySlice {
  fetchedAt: string;
  windowHours: number;
  zoneId: string;
  zoneName?: string;
  sampled: boolean;
  totalBotRequests: number;
  searchBotRequests: number;
  aiSearchBotRequests: number;
  aiTrainingBotRequests: number;
  aiAgentBotRequests: number;
  errorRate: number;
  crawlers: CloudflareCrawlerSeries[];
  topPaths: Array<{ path: string; crawler: string; requests: number; bytes: number; status4xx5xx: number }>;
  managedRobots?: {
    fetchedAt: string;
    status?: number;
    sitemaps: string[];
    userAgentCount: number;
    hasContentSignals: boolean;
  };
  error?: string;
}

export interface PerformanceObservatorySlice {
  fetchedAt: string;
  targetUrl: string;
  strategy: "mobile" | "desktop";
  lighthouse?: {
    performance: number;
    seo: number;
    accessibility: number;
    bestPractices: number;
    lcpMs?: number;
    cls?: number;
    tbtMs?: number;
    fcpMs?: number;
    source: "psi-api" | "lighthouse-cli";
  };
  crux?: {
    scope: "origin" | "url";
    lcpP75Ms?: number;
    inpP75Ms?: number;
    clsP75?: number;
    ttfbP75Ms?: number;
    lcpRating?: "good" | "needs-improvement" | "poor";
    inpRating?: "good" | "needs-improvement" | "poor";
    clsRating?: "good" | "needs-improvement" | "poor";
  };
  error?: string;
}

export type PushChannel = "indexnow" | "bing-submit" | "baidu-urls" | "gsc-sitemap";

export interface PushRecord {
  id: string;
  siteId: string;
  channel: PushChannel;
  at: string;
  urlCount: number;
  sampleUrls: string[];
  status: "ok" | "partial" | "error" | "skipped";
  statusCode?: number;
  successCount?: number;
  remainQuota?: number;
  message: string;
}

export interface QuotaState {
  provider: "google" | "bing" | "baidu" | "cloudflare" | "psi";
  metric: string;
  used?: number;
  limit?: number;
  remaining?: number;
  updatedAt: string;
  note?: string;
}

export interface ObservatoryAlert {
  id: string;
  siteId: string;
  severity: "info" | "warn" | "critical";
  kind:
    | "robots-blocking-search"
    | "ai-crawler-spike"
    | "4xx-5xx-spike"
    | "cwv-regression"
    | "push-quota-low"
    | "push-failed"
    | "sitemap-errors"
    | "blocker-finding"
    | "auth-error";
  title: string;
  detail: string;
  detectedAt: string;
  dismissed?: boolean;
}

export interface GeoCitationCheck {
  url: string;
  reachable: boolean;
  statusCode?: number;
  isOwnDomain: boolean;
  domain: string;
}

export interface GeoProbeRun {
  id: string;
  brandId: string;
  promptId: string;
  cluster: string;
  promptText: string;
  modelKey: string;
  probedAt: string;
  rawAnswer: string;
  brandMentioned: boolean;
  mentionCount: number;
  firstMentionRatio: number | null;
  sentiment: "positive" | "neutral" | "negative" | "mixed";
  competitorsMentioned: string[];
  citations: GeoCitationCheck[];
  usageTokens?: number;
}

export interface SiteObservatorySnapshot {
  siteId: string;
  updatedAt: string;
  healthScore: number;
  google?: GoogleObservatorySlice;
  bing?: BingObservatorySlice;
  baidu?: BaiduObservatorySlice;
  cloudflare?: CloudflareObservatorySlice;
  performance?: PerformanceObservatorySlice;
  alerts: ObservatoryAlert[];
  quotas: QuotaState[];
  sources: SourceStamp[];
}

export interface CliToolStatus {
  command: "gcloud" | "gsc" | "cf" | "wrangler" | "lighthouse" | "curl";
  available: boolean;
  version?: string;
  reason?: "not-installed" | "disabled" | "error";
  detail?: string;
  checkedAt: string;
  /** Host-managed provider phase when declared under `providers.cli` (2.23.0). */
  phase?: "disabled" | "checking" | "missing" | "installing" | "verifying" | "ready" | "failed";
  /** True when the CLI is a host-managed optional provider that can be installed on demand. */
  installable?: boolean;
}

export interface RepoSeoCheckReport {
  rootPath: string;
  checkedAt: string;
  totalFilesScanned: number;
  hasRobotsFile: boolean;
  robotsPaths: string[];
  hasSitemapFile: boolean;
  sitemapPaths: string[];
  hasLlmsTxt: boolean;
  llmsPaths: string[];
  hasIndexNowKeyFile: boolean;
  jsonLdFiles: string[];
  metaFiles: string[];
  issues: Array<{ severity: Severity; title: string; detail: string; filePath?: string }>;
}

export interface KnownWorkspaceProject {
  path: string;
  name: string;
  lastSeenAt: string;
  /** From `ctx.projects.list()` when the folder is a Vetta sidebar project. */
  spaceId?: string;
  location?: "local" | "ssh";
  source?: "vetta-project" | "derived";
}

export interface ObservatoryPersistedState {
  schemaVersion: 1;
  activeBrandId: string | null;
  activeSiteId: string | null;
  brands: BrandProfile[];
  sites: SiteProfile[];
  knownProjects: KnownWorkspaceProject[];
  auditRuns: Record<string, AuditRun[]>;
  snapshots: Record<string, SiteObservatorySnapshot>;
  pushLedger: PushRecord[];
  geoProbes: Record<string, GeoProbeRun[]>;
  cliStatuses: CliToolStatus[];
  repoReports: Record<string, RepoSeoCheckReport>;
  dismissedAlertIds: string[];
  /** Saved DiscoverableEntity records (agents, skills, MCPs, custom entities). */
  entities: DiscoverableEntity[];
  /** User timing for the background tasks; a missing entry uses the default. */
  scheduleSettings: ScheduleSettings;
}
