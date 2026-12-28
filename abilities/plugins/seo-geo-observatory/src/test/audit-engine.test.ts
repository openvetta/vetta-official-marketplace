import { describe, expect, it } from "vitest";
import {
  buildCrawlerMatrix,
  buildDeterministicAuditRun,
  diffAuditRuns,
  evaluateLlmsTxt,
  parseRobotsTxt,
} from "../domain/audit-engine";

describe("SEO & GEO deterministic audit engine", () => {
  it("parses robots.txt and distinguishes Search/AI-Search bots from AI-Training bots", () => {
    const robots = [
      "User-agent: *",
      "Allow: /",
      "User-agent: GPTBot",
      "Disallow: /",
      "User-agent: OAI-SearchBot",
      "Disallow: /",
      "Sitemap: https://acme.dev/sitemap.xml",
    ].join("\n");

    const parsed = parseRobotsTxt(robots);
    expect(parsed.sitemaps).toEqual(["https://acme.dev/sitemap.xml"]);

    const matrix = buildCrawlerMatrix(parsed, "/", {
      Googlebot: { statusCode: 200, blocked: false },
      PerplexityBot: { statusCode: 403, blocked: true },
    });

    const google = matrix.find((m) => m.token === "Googlebot");
    const oaiSearch = matrix.find((m) => m.token === "OAI-SearchBot");
    const gptBot = matrix.find((m) => m.token === "GPTBot");
    const perplexity = matrix.find((m) => m.token === "PerplexityBot");

    expect(google?.effectiveState).toBe("allowed");
    expect(oaiSearch?.effectiveState).toBe("blocked_by_robots");
    expect(gptBot?.effectiveState).toBe("blocked_by_robots");
    expect(perplexity?.effectiveState).toBe("blocked_by_edge");
  });

  it("validates llms.txt v2.1 structure and reports spec issues", () => {
    const valid = evaluateLlmsTxt(
      "https://acme.dev/llms.txt",
      200,
      "# Acme Docs\n> Concise guide to Acme Cloud.\n## Core\n- [API](https://acme.dev/docs/api)\n",
      true,
      true,
      { checked: 1, reachable: 1 },
    );
    expect(valid.exists).toBe(true);
    expect(valid.issues).toHaveLength(0);
    expect(valid.llmsFullExists).toBe(true);

    const invalid = evaluateLlmsTxt("https://acme.dev/llms.txt", 200, "Plain text without headings", false, false);
    expect(invalid.issues.length).toBeGreaterThanOrEqual(3);
  });

  it("produces reproducible SEO/GEO scores and computes run-to-run diff", () => {
    const weakHtml = `<!doctype html><html><head><meta name="robots" content="noindex"></head><body>Short text</body></html>`;
    const strongHtml = `<!doctype html><html lang="en"><head>
      <title>Acme Cloud — Managed Edge Observatory for Search Teams</title>
      <meta name="description" content="Acme Cloud provides deterministic technical SEO auditing, real AI crawler telemetry, and multi-engine indexing workflows for engineering teams." />
      <link rel="canonical" href="https://acme.dev/" />
      <meta property="og:title" content="Acme Cloud" />
      <meta property="og:description" content="Deterministic SEO & GEO platform." />
      <meta property="og:image" content="https://acme.dev/og.png" />
      <link rel="alternate" type="text/markdown" href="https://acme.dev/index.md" />
      <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Acme","sameAs":["https://github.com/acme"]}</script>
    </head><body>
      <h1>Acme Cloud Search Observatory</h1>
      <p>Acme Cloud is a unified observability platform that helps engineering teams monitor Google, Bing, Baidu, and Cloudflare crawler traffic with 99.9% reliability in 2026 across 12,000 tracked websites.</p>
      <h2>How does Acme monitor AI crawlers?</h2>
      <table><tr><th>Bot</th><th>Role</th></tr><tr><td>OAI-SearchBot</td><td>Search</td></tr></table>
      <ul><li>Real-time Cloudflare GraphQL tracking</li><li>Deterministic robots.txt verification</li><li>IndexNow &amp; Baidu push</li></ul>
      <time datetime="2026-12-01">Dec 1, 2026</time>
      <p>${"Detailed verifiable technical guidance covering crawl budgets, canonical alignment, structured data schemas, and server-side rendering benchmarks for search engines and generative answer platforms. ".repeat(5)}</p>
    </body></html>`;

    const run1 = buildDeterministicAuditRun({
      siteId: "site-1",
      url: "https://acme.dev",
      finalUrl: "https://acme.dev/",
      statusCode: 200,
      redirectHops: 2,
      headers: {},
      html: weakHtml,
      robotsTxtStatus: 404,
      robotsTxtBody: "",
      sitemapStatus: 404,
      sitemapBody: "",
      llmsTxtStatus: 404,
      llmsTxtBody: "",
      llmsFullExists: false,
      durationMs: 120,
      startedAt: "2026-12-28T00:00:00Z",
      finishedAt: "2026-12-28T00:00:01Z",
    });

    const run2 = buildDeterministicAuditRun({
      siteId: "site-1",
      url: "https://acme.dev",
      finalUrl: "https://acme.dev/",
      statusCode: 200,
      redirectHops: 0,
      headers: {},
      html: strongHtml,
      robotsTxtStatus: 200,
      robotsTxtBody: "User-agent: *\nAllow: /\nSitemap: https://acme.dev/sitemap.xml\n",
      sitemapStatus: 200,
      sitemapBody: "<urlset><url><loc>https://acme.dev/</loc></url></urlset>",
      llmsTxtStatus: 200,
      llmsTxtBody: "# Acme\n> Summary\n## Docs\n- [Home](https://acme.dev/)\n",
      llmsFullExists: true,
      durationMs: 95,
      startedAt: "2026-12-28T01:00:00Z",
      finishedAt: "2026-12-28T01:00:01Z",
    });

    expect(run1.hasBlocker).toBe(true);
    expect(run1.seoScore).toBeLessThan(60);
    expect(run2.hasBlocker).toBe(false);
    expect(run2.seoScore).toBeGreaterThanOrEqual(90);
    expect(run2.geoScore).toBeGreaterThanOrEqual(90);

    const diff = diffAuditRuns(run1, run2);
    expect(diff.seoScoreDelta).toBeGreaterThan(30);
    expect(diff.fixedFindings.length).toBeGreaterThan(3);
    expect(diff.newFindings.length).toBe(0);
  });
});
