import { KNOWN_CRAWLERS } from "./ai-crawlers";
import type {
  AuditDiffSummary,
  AuditFinding,
  AuditRun,
  CategoryScore,
  CrawlerMatrixEntry,
  LlmsTxtReport,
  PageAuditSummary,
} from "./observatory-types";

export interface RobotsGroup {
  agents: string[];
  allows: string[];
  disallows: string[];
}

export interface ParsedRobotsTxt {
  groups: RobotsGroup[];
  sitemaps: string[];
  contentSignals: string[];
}

export function parseRobotsTxt(raw: string): ParsedRobotsTxt {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  const contentSignals: string[] = [];
  let current: RobotsGroup | null = null;
  let seenRuleInCurrent = false;

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const colonIndex = line.indexOf(":");
    if (colonIndex <= 0) continue;

    const directive = line.slice(0, colonIndex).trim().toLowerCase();
    const value = line.slice(colonIndex + 1).trim();

    if (directive === "user-agent") {
      if (!current || seenRuleInCurrent) {
        current = { agents: [], allows: [], disallows: [] };
        groups.push(current);
        seenRuleInCurrent = false;
      }
      if (value) current.agents.push(value.toLowerCase());
    } else if (directive === "disallow") {
      if (!current) {
        current = { agents: ["*"], allows: [], disallows: [] };
        groups.push(current);
      }
      seenRuleInCurrent = true;
      if (value) current.disallows.push(value);
    } else if (directive === "allow") {
      if (!current) {
        current = { agents: ["*"], allows: [], disallows: [] };
        groups.push(current);
      }
      seenRuleInCurrent = true;
      if (value) current.allows.push(value);
    } else if (directive === "sitemap" && value) {
      sitemaps.push(value);
    } else if (directive === "content-signal" && value) {
      contentSignals.push(value);
    }
  }

  return { groups, sitemaps, contentSignals };
}

function robotsRuleMatchesPath(pattern: string, path: string): boolean {
  if (!pattern) return false;
  const endAnchored = pattern.endsWith("$");
  const cleanPattern = endAnchored ? pattern.slice(0, -1) : pattern;
  const escaped = cleanPattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  const regex = new RegExp(`^${escaped}${endAnchored ? "$" : ""}`);
  return regex.test(path);
}

export function evaluateRobotsForAgent(
  parsed: ParsedRobotsTxt,
  agentToken: string,
  targetPath = "/",
): { state: "allowed" | "blocked" | "unspecified"; matchedRule?: string } {
  const tokenLower = agentToken.toLowerCase();
  const specificGroups = parsed.groups.filter((g) => g.agents.some((a) => a === tokenLower));
  const wildcardGroups = parsed.groups.filter((g) => g.agents.includes("*"));
  const activeGroups = specificGroups.length > 0 ? specificGroups : wildcardGroups;

  if (activeGroups.length === 0) {
    return { state: "unspecified" };
  }

  let bestAllow = "";
  let bestDisallow = "";

  for (const group of activeGroups) {
    for (const rule of group.allows) {
      if (robotsRuleMatchesPath(rule, targetPath) && rule.length > bestAllow.length) {
        bestAllow = rule;
      }
    }
    for (const rule of group.disallows) {
      if (robotsRuleMatchesPath(rule, targetPath) && rule.length > bestDisallow.length) {
        bestDisallow = rule;
      }
    }
  }

  if (!bestAllow && !bestDisallow) {
    return { state: "allowed" };
  }
  if (bestAllow.length >= bestDisallow.length) {
    return { state: "allowed", matchedRule: bestAllow ? `Allow: ${bestAllow}` : undefined };
  }
  return { state: "blocked", matchedRule: `Disallow: ${bestDisallow}` };
}

export function buildCrawlerMatrix(
  parsedRobots: ParsedRobotsTxt | null,
  targetPath = "/",
  edgeProbes: Record<string, { statusCode: number; blocked: boolean }> = {},
): CrawlerMatrixEntry[] {
  return KNOWN_CRAWLERS.map((spec) => {
    const robotsEval = parsedRobots
      ? evaluateRobotsForAgent(parsedRobots, spec.token, targetPath)
      : { state: "unspecified" as const };
    const edgeProbe = edgeProbes[spec.token];
    const edgeState = !edgeProbe
      ? "skipped"
      : edgeProbe.blocked
        ? "blocked_by_edge"
        : "allowed";

    let effectiveState: CrawlerMatrixEntry["effectiveState"] = "allowed";
    if (edgeState === "blocked_by_edge") {
      effectiveState = "blocked_by_edge";
    } else if (robotsEval.state === "blocked" && spec.robotsEffective) {
      effectiveState = "blocked_by_robots";
    }

    return {
      token: spec.token,
      vendor: spec.vendor,
      category: spec.category,
      purpose: spec.purpose,
      robotsState: robotsEval.state,
      edgeState,
      effectiveState,
      matchedRule: robotsEval.matchedRule,
      edgeStatusCode: edgeProbe?.statusCode,
      note: spec.note,
    };
  });
}

export function evaluateLlmsTxt(
  url: string,
  statusCode: number,
  body: string,
  llmsFullExists: boolean,
  markdownAlternateFound: boolean,
  checkedLinks: { checked: number; reachable: number } = { checked: 0, reachable: 0 },
): LlmsTxtReport {
  const exists = statusCode >= 200 && statusCode < 300 && body.trim().length > 0;
  const issues: string[] = [];

  if (!exists) {
    return {
      url,
      exists: false,
      statusCode,
      hasH1: false,
      hasSummaryBlockquote: false,
      sectionCount: 0,
      linkCount: 0,
      reachableSampleLinks: 0,
      checkedSampleLinks: 0,
      byteSize: 0,
      llmsFullExists,
      markdownAlternateFound,
      issues: ["No /llms.txt found (optional agent readability enhancement, not a confirmed search ranking factor)."],
    };
  }

  const lines = body.replace(/^\uFEFF/, "").split(/\r?\n/);
  const hasH1 = lines.some((l) => /^#\s+\S+/.test(l));
  const hasSummaryBlockquote = lines.some((l) => /^>\s+\S+/.test(l));
  const sectionCount = lines.filter((l) => /^##\s+\S+/.test(l)).length;
  const links = body.match(/\[[^\]]+\]\(https?:\/\/[^)\s]+\)/g) ?? [];
  const byteSize = new TextEncoder().encode(body).byteLength;

  if (!hasH1) issues.push("Missing required H1 title (# Site Name) per llms.txt v2.1 spec.");
  if (!hasSummaryBlockquote) issues.push("Missing summary blockquote (> ...) under H1.");
  if (sectionCount === 0) issues.push("No H2 (##) sections organizing links.");
  if (links.length === 0) issues.push("No Markdown links [label](https://...) found.");
  if (byteSize > 100_000) issues.push(`llms.txt is large (${Math.round(byteSize / 1024)} KB); consider linking concise .md pages.`);
  if (checkedLinks.checked > 0 && checkedLinks.reachable < checkedLinks.checked) {
    issues.push(`${checkedLinks.checked - checkedLinks.reachable} sampled llms.txt link(s) failed HTTP reachability.`);
  }

  return {
    url,
    exists: true,
    statusCode,
    hasH1,
    hasSummaryBlockquote,
    sectionCount,
    linkCount: links.length,
    reachableSampleLinks: checkedLinks.reachable,
    checkedSampleLinks: checkedLinks.checked,
    byteSize,
    llmsFullExists,
    markdownAlternateFound,
    issues,
  };
}

function stripTags(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function extractMetaContent(html: string, nameOrProp: string): string | null {
  const escaped = nameOrProp.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`<meta[^>]+(?:name|property)=["']${escaped}["'][^>]+content=["']([^"']*)["'][^>]*>`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:name|property)=["']${escaped}["'][^>]*>`, "i"),
  ];
  for (const re of patterns) {
    const match = html.match(re);
    if (match) return match[1].trim();
  }
  return null;
}

function extractCanonical(html: string): string | null {
  const patterns = [
    /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["'][^>]*>/i,
    /<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["'][^>]*>/i,
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m) return m[1].trim();
  }
  return null;
}

function extractJsonLd(html: string): { types: string[]; sameAs: string[]; invalidCount: number } {
  const types = new Set<string>();
  const sameAs = new Set<string>();
  let invalidCount = 0;

  const matches = html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const match of matches) {
    const raw = match[1].trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      const visit = (node: unknown) => {
        if (!node || typeof node !== "object") return;
        if (Array.isArray(node)) {
          node.forEach(visit);
          return;
        }
        const record = node as Record<string, unknown>;
        const t = record["@type"];
        if (typeof t === "string") types.add(t);
        else if (Array.isArray(t)) t.forEach((v) => typeof v === "string" && types.add(v));

        const s = record.sameAs;
        if (typeof s === "string") sameAs.add(s);
        else if (Array.isArray(s)) s.forEach((v) => typeof v === "string" && sameAs.add(v));

        if (Array.isArray(record["@graph"])) {
          record["@graph"].forEach(visit);
        }
      };
      visit(parsed);
    } catch {
      invalidCount += 1;
    }
  }

  return { types: [...types], sameAs: [...sameAs], invalidCount };
}

export function analyzeHtmlPage(input: {
  url: string;
  finalUrl: string;
  statusCode: number;
  redirectHops: number;
  headers: Record<string, string>;
  html: string;
}): { summary: PageAuditSummary; invalidJsonLdCount: number; markdownAlternateFound: boolean } {
  const { url, finalUrl, statusCode, redirectHops, headers, html } = input;
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripTags(titleMatch[1]) : "";
  const metaDescription = extractMetaContent(html, "description") ?? "";
  const canonical = extractCanonical(html);
  const metaRobots = extractMetaContent(html, "robots");
  const xRobotsTag = Object.entries(headers).find(([k]) => k.toLowerCase() === "x-robots-tag")?.[1] ?? null;

  const h1List: string[] = [];
  for (const m of html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)) {
    const text = stripTags(m[1]);
    if (text) h1List.push(text);
  }

  const hreflangMatches = html.match(/<link[^>]+rel=["']alternate["'][^>]+hreflang=/gi) ?? [];
  const ogTitle = extractMetaContent(html, "og:title");
  const ogDesc = extractMetaContent(html, "og:description");
  const ogImage = extractMetaContent(html, "og:image");
  const ogComplete = Boolean(ogTitle && ogDesc && ogImage);

  const markdownAlternateFound =
    /<link[^>]+rel=["']alternate["'][^>]+type=["']text\/markdown["']/i.test(html) ||
    /<link[^>]+type=["']text\/markdown["'][^>]+rel=["']alternate["']/i.test(html) ||
    Object.entries(headers).some(([k, v]) => k.toLowerCase() === "link" && /type=["']?text\/markdown/i.test(v));

  const jsonLd = extractJsonLd(html);
  const plainText = stripTags(html);
  const words = plainText.split(/[\s\u3000]+/).filter(Boolean);
  const cjkChars = (plainText.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const wordCount = Math.max(words.length, Math.round(cjkChars * 0.7));
  const htmlTextRatio = html.length > 0 ? Number((plainText.length / html.length).toFixed(3)) : 0;

  // Citability signals
  const paragraphs = [...html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((m) => stripTags(m[1]))
    .filter((p) => p.length >= 40);
  const firstParagraph = paragraphs[0] ?? "";
  const answerFirstDetected =
    firstParagraph.length >= 60 &&
    (/\b(is|are|provides|helps|enables|means|refers to)\b/i.test(firstParagraph) || /是|提供|支持|用于/.test(firstParagraph));

  const faqCount =
    (html.match(/<details\b/gi) ?? []).length +
    (jsonLd.types.includes("FAQPage") ? 1 : 0) +
    ([...html.matchAll(/<h[23]\b[^>]*>([\s\S]*?)<\/h[23]>/gi)].filter((m) => /[?？]\s*$/.test(stripTags(m[1]))).length);

  const tableOrListCount = (html.match(/<(?:table|ul|ol)\b/gi) ?? []).length;
  const statMatches = plainText.match(/\b\d+(?:\.\d+)?%\b|\b20[12]\d\b|\b\d+(?:,\d{3})+\b/g) ?? [];
  const statCitationCount = statMatches.length;

  const hasAuthorSignal =
    Boolean(extractMetaContent(html, "author")) ||
    jsonLd.types.includes("Person") ||
    /rel=["']author["']/i.test(html) ||
    /"author"\s*:/i.test(html);
  const hasDateSignal =
    Boolean(extractMetaContent(html, "article:published_time")) ||
    Boolean(extractMetaContent(html, "article:modified_time")) ||
    /<time\b/i.test(html) ||
    /"datePublished"|"dateModified"/i.test(html);

  const imgTags = html.match(/<img\b[^>]*>/gi) ?? [];
  const imagesMissingAlt = imgTags.filter((tag) => !/\balt=["'][^"']+["']/i.test(tag)).length;

  let host = "";
  try {
    host = new URL(finalUrl).hostname.toLowerCase();
  } catch {
    host = "";
  }
  const anchorHrefs = [...html.matchAll(/<a\b[^>]+href=["']([^"'#]+)["']/gi)].map((m) => m[1]);
  const internalLinksCount = anchorHrefs.filter((href) => {
    if (href.startsWith("/") && !href.startsWith("//")) return true;
    try {
      return host !== "" && new URL(href, finalUrl).hostname.toLowerCase() === host;
    } catch {
      return false;
    }
  }).length;

  return {
    summary: {
      url,
      finalUrl,
      statusCode,
      redirectHops,
      title,
      metaDescription,
      canonical,
      metaRobots,
      xRobotsTag,
      h1List,
      hreflangCount: hreflangMatches.length,
      ogComplete,
      jsonLdTypes: jsonLd.types,
      sameAsLinks: jsonLd.sameAs,
      wordCount,
      htmlTextRatio,
      answerFirstDetected,
      faqCount,
      tableOrListCount,
      statCitationCount,
      hasAuthorSignal,
      hasDateSignal,
      imagesTotal: imgTags.length,
      imagesMissingAlt,
      internalLinksCount,
    },
    invalidJsonLdCount: jsonLd.invalidCount,
    markdownAlternateFound,
  };
}

export interface DeterministicAuditInputs {
  siteId: string;
  url: string;
  finalUrl: string;
  statusCode: number;
  redirectHops: number;
  headers: Record<string, string>;
  html: string;
  robotsTxtStatus: number;
  robotsTxtBody: string;
  sitemapStatus: number;
  sitemapBody: string;
  llmsTxtStatus: number;
  llmsTxtBody: string;
  llmsFullExists: boolean;
  llmsSampleLinks?: { checked: number; reachable: number };
  edgeCrawlerProbes?: Record<string, { statusCode: number; blocked: boolean }>;
  durationMs: number;
  startedAt: string;
  finishedAt: string;
}

export function buildDeterministicAuditRun(inputs: DeterministicAuditInputs): AuditRun {
  const { summary, invalidJsonLdCount, markdownAlternateFound } = analyzeHtmlPage({
    url: inputs.url,
    finalUrl: inputs.finalUrl,
    statusCode: inputs.statusCode,
    redirectHops: inputs.redirectHops,
    headers: inputs.headers,
    html: inputs.html,
  });

  const robotsFound = inputs.robotsTxtStatus >= 200 && inputs.robotsTxtStatus < 300 && inputs.robotsTxtBody.trim().length > 0;
  const parsedRobots = robotsFound ? parseRobotsTxt(inputs.robotsTxtBody) : null;
  let targetPath = "/";
  try {
    targetPath = new URL(inputs.finalUrl).pathname || "/";
  } catch {
    targetPath = "/";
  }
  const crawlerMatrix = buildCrawlerMatrix(parsedRobots, targetPath, inputs.edgeCrawlerProbes ?? {});

  const sitemapUrls = parsedRobots?.sitemaps ?? [];
  const sitemapValid =
    inputs.sitemapStatus >= 200 &&
    inputs.sitemapStatus < 300 &&
    /<(?:urlset|sitemapindex)\b/i.test(inputs.sitemapBody);

  const origin = (() => {
    try {
      return new URL(inputs.finalUrl).origin;
    } catch {
      return inputs.url.replace(/\/$/, "");
    }
  })();

  const llmsTxt = evaluateLlmsTxt(
    `${origin}/llms.txt`,
    inputs.llmsTxtStatus,
    inputs.llmsTxtBody,
    inputs.llmsFullExists,
    markdownAlternateFound,
    inputs.llmsSampleLinks,
  );

  const findings: AuditFinding[] = [];
  let seq = 1;
  const add = (item: Omit<AuditFinding, "id" | "deterministic">) => {
    findings.push({
      id: `${item.checkId}-${seq++}`,
      deterministic: true,
      ...item,
    });
  };

  // --- SEO: Crawlability & Indexability ---
  const noindexMeta = Boolean(summary.metaRobots && /noindex/i.test(summary.metaRobots));
  const noindexHeader = Boolean(summary.xRobotsTag && /noindex/i.test(summary.xRobotsTag));
  add({
    checkId: "SEO-HTTP-STATUS",
    domain: "seo",
    category: "crawlability",
    title: inputs.statusCode >= 200 && inputs.statusCode < 300 ? "Homepage returns HTTP 200" : `Target returned HTTP ${inputs.statusCode}`,
    severity: inputs.statusCode >= 400 ? "blocker" : "minor",
    status: inputs.statusCode >= 200 && inputs.statusCode < 300 ? "pass" : "fail",
    confidence: "confirmed",
    weight: 10,
    evidence: { url: inputs.finalUrl, statusCode: inputs.statusCode, measured: { redirectHops: inputs.redirectHops } },
    fixSummary: "Ensure the canonical landing page resolves cleanly with HTTP 200 and <= 1 redirect hop.",
    verifyCriterion: `GET ${inputs.url} returns HTTP 200 with redirectHops <= 1.`,
  });

  if (inputs.redirectHops > 1) {
    add({
      checkId: "SEO-REDIRECT-CHAIN",
      domain: "seo",
      category: "crawlability",
      title: `Redirect chain detected (${inputs.redirectHops} hops)`,
      severity: "major",
      status: "warn",
      confidence: "confirmed",
      weight: 5,
      evidence: { url: inputs.url, snippet: `${inputs.url} -> ${inputs.finalUrl}`, measured: { redirectHops: inputs.redirectHops } },
      fixSummary: "Collapse multi-hop redirects into a single 301 redirect directly to the canonical HTTPS URL.",
      verifyCriterion: "Redirect chain length is 0 or 1 hop.",
    });
  }

  add({
    checkId: "SEO-NOINDEX-CHECK",
    domain: "seo",
    category: "crawlability",
    title: noindexMeta || noindexHeader ? "Page is blocked from indexing via noindex" : "No noindex directive blocking page",
    severity: "blocker",
    status: noindexMeta || noindexHeader ? "fail" : "pass",
    confidence: "confirmed",
    weight: 10,
    evidence: {
      url: inputs.finalUrl,
      header: summary.xRobotsTag ?? undefined,
      snippet: summary.metaRobots ?? undefined,
    },
    fixSummary: "Remove noindex from meta robots and X-Robots-Tag HTTP response headers on indexable pages.",
    verifyCriterion: "Neither <meta name='robots'> nor X-Robots-Tag contains 'noindex'.",
  });

  add({
    checkId: "SEO-CANONICAL",
    domain: "seo",
    category: "crawlability",
    title: summary.canonical ? "Canonical link tag present" : "Missing rel=canonical link tag",
    severity: "major",
    status: summary.canonical ? "pass" : "fail",
    confidence: "confirmed",
    weight: 6,
    evidence: { url: inputs.finalUrl, selector: "link[rel='canonical']", snippet: summary.canonical ?? "none" },
    fixSummary: `Add <link rel="canonical" href="${inputs.finalUrl}" /> inside <head>.`,
    verifyCriterion: "HTML <head> includes an absolute self-referencing canonical URL.",
  });

  // --- SEO: Sitemap & Robots ---
  add({
    checkId: "SEO-ROBOTS-TXT",
    domain: "seo",
    category: "sitemap",
    title: robotsFound ? "robots.txt reachable" : "robots.txt missing or empty",
    severity: "major",
    status: robotsFound ? "pass" : "warn",
    confidence: "confirmed",
    weight: 5,
    evidence: { url: `${origin}/robots.txt`, statusCode: inputs.robotsTxtStatus },
    fixSummary: "Publish a valid /robots.txt declaring Sitemap URLs and explicit crawler access rules.",
    verifyCriterion: "GET /robots.txt returns HTTP 200 with valid directives.",
  });

  add({
    checkId: "SEO-SITEMAP-XML",
    domain: "seo",
    category: "sitemap",
    title: sitemapValid ? "Valid XML sitemap reachable" : "XML sitemap missing or invalid",
    severity: "major",
    status: sitemapValid ? "pass" : "fail",
    confidence: "confirmed",
    weight: 7,
    evidence: {
      url: sitemapUrls[0] ?? `${origin}/sitemap.xml`,
      statusCode: inputs.sitemapStatus,
      measured: { declaredInRobots: sitemapUrls.length },
    },
    fixSummary: "Generate a valid /sitemap.xml (<urlset> or <sitemapindex>) and reference it in /robots.txt.",
    verifyCriterion: "GET sitemap URL returns HTTP 200 with <urlset> or <sitemapindex> XML.",
  });

  // --- SEO: Metadata & Social ---
  const titleLen = summary.title.length;
  add({
    checkId: "SEO-TITLE",
    domain: "seo",
    category: "metadata",
    title:
      titleLen === 0
        ? "Missing <title> tag"
        : titleLen < 15 || titleLen > 70
          ? `Title length suboptimal (${titleLen} chars)`
          : "Title tag length optimal",
    severity: titleLen === 0 ? "blocker" : "minor",
    status: titleLen === 0 ? "fail" : titleLen < 15 || titleLen > 70 ? "warn" : "pass",
    confidence: "confirmed",
    weight: 6,
    evidence: { url: inputs.finalUrl, selector: "title", snippet: summary.title || "(empty)", measured: { length: titleLen } },
    fixSummary: "Write a descriptive unique <title> between 20 and 65 characters.",
    verifyCriterion: "<title> exists and is 15–70 characters.",
  });

  const descLen = summary.metaDescription.length;
  add({
    checkId: "SEO-META-DESC",
    domain: "seo",
    category: "metadata",
    title:
      descLen === 0
        ? "Missing meta description"
        : descLen < 50 || descLen > 170
          ? `Meta description length suboptimal (${descLen} chars)`
          : "Meta description present and well-sized",
    severity: descLen === 0 ? "major" : "minor",
    status: descLen === 0 ? "fail" : descLen < 50 || descLen > 170 ? "warn" : "pass",
    confidence: "confirmed",
    weight: 5,
    evidence: {
      url: inputs.finalUrl,
      selector: "meta[name='description']",
      snippet: summary.metaDescription.slice(0, 180) || "(empty)",
      measured: { length: descLen },
    },
    fixSummary: "Add a clear meta description summarizing page value (70–160 characters).",
    verifyCriterion: "<meta name='description'> exists and is 50–170 characters.",
  });

  add({
    checkId: "SEO-OPENGRAPH",
    domain: "seo",
    category: "metadata",
    title: summary.ogComplete ? "Open Graph tags complete" : "Incomplete Open Graph tags (og:title/description/image)",
    severity: "minor",
    status: summary.ogComplete ? "pass" : "warn",
    confidence: "confirmed",
    weight: 4,
    evidence: { url: inputs.finalUrl, measured: { ogComplete: summary.ogComplete } },
    fixSummary: "Include og:title, og:description, and og:image metadata for social & AI previews.",
    verifyCriterion: "og:title, og:description, and og:image are all non-empty.",
  });

  // --- SEO: Structure & Schema ---
  add({
    checkId: "SEO-H1-STRUCTURE",
    domain: "seo",
    category: "structure",
    title:
      summary.h1List.length === 1
        ? "Single H1 heading present"
        : summary.h1List.length === 0
          ? "Missing H1 heading"
          : `Multiple H1 headings found (${summary.h1List.length})`,
    severity: summary.h1List.length === 0 ? "major" : "minor",
    status: summary.h1List.length === 1 ? "pass" : summary.h1List.length === 0 ? "fail" : "warn",
    confidence: "confirmed",
    weight: 5,
    evidence: { url: inputs.finalUrl, selector: "h1", snippet: summary.h1List.join(" | ") || "(none)" },
    fixSummary: "Use exactly one primary <h1> matching the page's core topic.",
    verifyCriterion: "Page DOM contains exactly one non-empty <h1>.",
  });

  add({
    checkId: "SEO-JSONLD-SCHEMA",
    domain: "seo",
    category: "structure",
    title:
      invalidJsonLdCount > 0
        ? `Invalid JSON-LD script blocks detected (${invalidJsonLdCount})`
        : summary.jsonLdTypes.length > 0
          ? `Structured data detected (${summary.jsonLdTypes.join(", ")})`
          : "No JSON-LD structured data detected",
    severity: invalidJsonLdCount > 0 ? "major" : "minor",
    status: invalidJsonLdCount > 0 ? "fail" : summary.jsonLdTypes.length > 0 ? "pass" : "warn",
    confidence: "confirmed",
    weight: 6,
    evidence: {
      url: inputs.finalUrl,
      selector: "script[type='application/ld+json']",
      snippet: summary.jsonLdTypes.join(", ") || "(none)",
      measured: { invalidJsonLdCount },
    },
    fixSummary: "Add valid Schema.org JSON-LD (Organization, WebSite, Article/Product/SoftwareApplication) matching visible page copy.",
    verifyCriterion: "All JSON-LD blocks parse cleanly and declare core @type entities.",
  });

  if (summary.imagesTotal > 0 && summary.imagesMissingAlt > 0) {
    add({
      checkId: "SEO-IMG-ALT",
      domain: "seo",
      category: "content",
      title: `${summary.imagesMissingAlt} of ${summary.imagesTotal} images missing alt text`,
      severity: "minor",
      status: "warn",
      confidence: "confirmed",
      weight: 4,
      evidence: { url: inputs.finalUrl, measured: { total: summary.imagesTotal, missingAlt: summary.imagesMissingAlt } },
      fixSummary: "Add concise descriptive alt attributes to meaningful images.",
      verifyCriterion: "Zero informative <img> tags lack alt attributes.",
    });
  }

  // --- GEO: AI Crawler Access ---
  const searchVisibilityBots = crawlerMatrix.filter((c) => c.category === "search" || c.category === "ai-search");
  const blockedSearchBots = searchVisibilityBots.filter((c) => c.effectiveState !== "allowed");
  add({
    checkId: "GEO-SEARCH-BOT-ACCESS",
    domain: "geo",
    category: "ai-crawlers",
    title:
      blockedSearchBots.length === 0
        ? "All Search & AI-Search crawlers allowed"
        : `Search/AI-Search crawlers blocked: ${blockedSearchBots.map((b) => b.token).join(", ")}`,
    severity: blockedSearchBots.some((b) => b.token === "Googlebot" || b.token === "Bingbot") ? "blocker" : "major",
    status: blockedSearchBots.length === 0 ? "pass" : "fail",
    confidence: "confirmed",
    weight: 12,
    evidence: {
      url: `${origin}/robots.txt`,
      snippet: blockedSearchBots.map((b) => `${b.token}: ${b.effectiveState} (${b.matchedRule ?? b.edgeStatusCode ?? ""})`).join("; ") || "all allowed",
    },
    fixSummary: "Allow Googlebot, Bingbot, Baiduspider, OAI-SearchBot, Claude-SearchBot, and PerplexityBot in robots.txt and WAF.",
    verifyCriterion: "Zero search or ai-search crawlers return blocked_by_robots or blocked_by_edge.",
  });

  const thinHtml = summary.wordCount < 120 || summary.htmlTextRatio < 0.02;
  add({
    checkId: "GEO-SSR-HTML-READABILITY",
    domain: "geo",
    category: "ai-crawlers",
    title: thinHtml
      ? `Low server-rendered text in raw HTML (${summary.wordCount} words, ratio ${(summary.htmlTextRatio * 100).toFixed(1)}%)`
      : `Raw HTML contains extractable copy (${summary.wordCount} words)`,
    severity: "major",
    status: thinHtml ? "fail" : "pass",
    confidence: "confirmed",
    weight: 10,
    evidence: {
      url: inputs.finalUrl,
      measured: { wordCount: summary.wordCount, htmlTextRatio: summary.htmlTextRatio },
    },
    fixSummary: "Ensure primary copy is server-side rendered or pre-rendered; most AI crawlers do not execute client-side JS.",
    verifyCriterion: "Raw HTML response yields >= 120 words and >= 2% text ratio without JS execution.",
  });

  // --- GEO: Citability ---
  const citabilitySignals = [
    summary.answerFirstDetected,
    summary.tableOrListCount >= 2,
    summary.statCitationCount >= 3,
    summary.faqCount >= 1,
    summary.hasDateSignal,
  ].filter(Boolean).length;

  add({
    checkId: "GEO-CITABILITY-STRUCTURE",
    domain: "geo",
    category: "citability",
    title:
      citabilitySignals >= 4
        ? "Strong extractable citability structure"
        : `Citability structure can be strengthened (${citabilitySignals}/5 signals)`,
    severity: citabilitySignals <= 1 ? "major" : "minor",
    status: citabilitySignals >= 4 ? "pass" : citabilitySignals >= 2 ? "warn" : "fail",
    confidence: "likely",
    weight: 12,
    evidence: {
      url: inputs.finalUrl,
      measured: {
        answerFirstDetected: summary.answerFirstDetected,
        tableOrListCount: summary.tableOrListCount,
        statCitationCount: summary.statCitationCount,
        faqCount: summary.faqCount,
        hasDateSignal: summary.hasDateSignal,
      },
    },
    fixSummary: "Lead key pages with a concise answer-first summary, structured comparison tables/lists, dated verifiable metrics, and explicit publish/modified dates.",
    verifyCriterion: "At least 4 of 5 citability signals (answer-first, lists/tables, dated stats, Q&A/FAQ, timestamps) are present.",
  });

  // --- GEO: Entity & Authority ---
  const hasOrgOrPerson = summary.jsonLdTypes.some((t) => ["Organization", "Corporation", "LocalBusiness", "Person", "SoftwareApplication"].includes(t));
  const hasSameAs = summary.sameAsLinks.length > 0;
  add({
    checkId: "GEO-ENTITY-AUTHORITY",
    domain: "geo",
    category: "entity",
    title:
      hasOrgOrPerson && hasSameAs
        ? `Entity schema & sameAs links declared (${summary.sameAsLinks.length})`
        : "Weak entity disambiguation (missing Organization/Person JSON-LD or sameAs links)",
    severity: "major",
    status: hasOrgOrPerson && hasSameAs ? "pass" : hasOrgOrPerson || summary.hasAuthorSignal ? "warn" : "fail",
    confidence: "confirmed",
    weight: 10,
    evidence: {
      url: inputs.finalUrl,
      snippet: summary.sameAsLinks.slice(0, 5).join(", ") || "(no sameAs links)",
      measured: { hasOrgOrPerson, sameAsCount: summary.sameAsLinks.length, hasAuthorSignal: summary.hasAuthorSignal },
    },
    fixSummary: "Declare Organization/Person JSON-LD with verified sameAs URLs (GitHub, LinkedIn, Wikipedia/Wikidata, X) and explicit author attribution.",
    verifyCriterion: "JSON-LD includes Organization or Person with >= 1 authoritative sameAs profile link.",
  });

  // --- GEO: llms.txt & Agent UX (clearly framed as agent hygiene, not ranking guarantee) ---
  add({
    checkId: "GEO-LLMS-TXT",
    domain: "geo",
    category: "agent-ux",
    title: llmsTxt.exists
      ? llmsTxt.issues.length === 0
        ? `llms.txt valid (${llmsTxt.linkCount} links)`
        : `llms.txt found with ${llmsTxt.issues.length} spec warning(s)`
      : "No /llms.txt found (optional agent readability enhancement)",
    severity: "minor",
    status: llmsTxt.exists && llmsTxt.issues.length === 0 ? "pass" : llmsTxt.exists ? "warn" : "info",
    confidence: "confirmed",
    weight: 6,
    evidence: {
      url: llmsTxt.url,
      statusCode: llmsTxt.statusCode,
      snippet: llmsTxt.issues.join(" ") || `H1 + ${llmsTxt.sectionCount} sections + ${llmsTxt.linkCount} links`,
    },
    fixSummary: "Optionally publish /llms.txt following v2.1 format (# Title, > Summary, ## Sections with clean doc links) and Markdown alternate links for AI agents.",
    verifyCriterion: "GET /llms.txt returns HTTP 200 with H1, blockquote summary, H2 sections, and reachable links.",
  });

  // Compute reproducible category & domain scores
  const categoryMap = new Map<string, { domain: "seo" | "geo"; weight: number; earned: number; total: number; passed: number; warned: number; failed: number; skipped: number; blocker: boolean }>();
  for (const f of findings) {
    const key = `${f.domain}:${f.category}`;
    const bucket = categoryMap.get(key) ?? {
      domain: f.domain,
      weight: 0,
      earned: 0,
      total: 0,
      passed: 0,
      warned: 0,
      failed: 0,
      skipped: 0,
      blocker: false,
    };
    if (f.status === "skipped") {
      bucket.skipped += 1;
      categoryMap.set(key, bucket);
      continue;
    }
    bucket.weight += f.weight;
    bucket.total += f.weight;
    if (f.status === "pass") {
      bucket.earned += f.weight;
      bucket.passed += 1;
    } else if (f.status === "info") {
      bucket.earned += f.weight * 0.75;
      bucket.passed += 1;
    } else if (f.status === "warn") {
      bucket.earned += f.weight * 0.55;
      bucket.warned += 1;
    } else {
      bucket.failed += 1;
      if (f.severity === "blocker") bucket.blocker = true;
    }
    categoryMap.set(key, bucket);
  }

  const categoryScores: CategoryScore[] = [];
  for (const [key, b] of categoryMap.entries()) {
    const category = key.split(":")[1] ?? key;
    const rawScore = b.total > 0 ? Math.round((b.earned / b.total) * 100) : 100;
    categoryScores.push({
      category,
      domain: b.domain,
      score: b.blocker ? 0 : rawScore,
      weight: b.weight,
      passed: b.passed,
      warned: b.warned,
      failed: b.failed,
      skipped: b.skipped,
    });
  }

  const computeDomainScore = (domain: "seo" | "geo"): number => {
    const list = categoryScores.filter((c) => c.domain === domain && c.weight > 0);
    if (list.length === 0) return 0;
    const totalWeight = list.reduce((acc, c) => acc + c.weight, 0);
    const weighted = list.reduce((acc, c) => acc + c.score * c.weight, 0);
    return Math.round(weighted / totalWeight);
  };

  const hasBlocker = findings.some((f) => f.status === "fail" && f.severity === "blocker");

  return {
    id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    siteId: inputs.siteId,
    url: inputs.url,
    startedAt: inputs.startedAt,
    finishedAt: inputs.finishedAt,
    durationMs: inputs.durationMs,
    seoScore: computeDomainScore("seo"),
    geoScore: computeDomainScore("geo"),
    hasBlocker,
    categoryScores,
    page: summary,
    robotsTxtFound: robotsFound,
    sitemapUrls,
    sitemapValid,
    crawlerMatrix,
    llmsTxt,
    findings,
  };
}

export function diffAuditRuns(previous: AuditRun, current: AuditRun): AuditDiffSummary {
  const activeKey = (f: AuditFinding) => `${f.checkId}::${f.status}`;
  const prevIssues = previous.findings.filter((f) => f.status === "fail" || f.status === "warn");
  const currIssues = current.findings.filter((f) => f.status === "fail" || f.status === "warn");

  const prevIds = new Set(prevIssues.map((f) => f.checkId));
  const currIds = new Set(currIssues.map((f) => f.checkId));

  const newFindings = currIssues.filter((f) => !prevIds.has(f.checkId));
  const fixedFindings = prevIssues.filter((f) => !currIds.has(f.checkId));
  const persistingFindings = currIssues.filter((f) => prevIds.has(f.checkId));

  void activeKey;
  return {
    previousRunId: previous.id,
    currentRunId: current.id,
    seoScoreDelta: current.seoScore - previous.seoScore,
    geoScoreDelta: current.geoScore - previous.geoScore,
    newFindings,
    fixedFindings,
    persistingFindings,
  };
}
