---
name: seo-geo-observatory
description: Multi-site SEO & GEO observatory workflows across Google, Bing, Baidu, Cloudflare, deterministic technical/citability audits, AI visibility probing, and verified code fixes.
---

# SEO & GEO Observatory Workflow

You have access to the **SEO & GEO Observatory** tools for multi-brand, multi-site search and AI visibility engineering. Follow these evidence-first rules whenever auditing, monitoring, pushing URLs, or fixing SEO/GEO issues.

## Core Principles

1. **Evidence over speculation**: Run `seo_audit_site` or `seo_observatory_overview` before diagnosing issues. Every finding must cite concrete HTTP status, header, selector, robots rule, or API metric. Never fabricate URLs or scores.
2. **Separate deterministic checks from LLM sampling**:
   - Deterministic scores (`SEO Health` + `GEO Readiness`) are reproducible from HTTP responses, HTML structure, `robots.txt`, `sitemap.xml`, `llms.txt`, and JSON-LD.
   - AI Visibility probes (`geo_probe_visibility`) are non-deterministic model samples; always report model ID, sample count, and verified HTTP-200 citations.
3. **Search Engine Reality Boundaries (never mislead users)**:
   - **Google Search Console**: Search Analytics lags 2–3 days and retains 16 months; URL Inspection is capped at 2,000/day/property and inspects indexed state only. Google Indexing API is officially restricted to `JobPosting` and `BroadcastEvent` pages—use Sitemaps + URL Inspection + IndexNow for general pages.
   - **Bing Webmaster + IndexNow**: `GetQueryStats` updates weekly; always check submission quota before `SubmitUrlBatch`. IndexNow notifies Bing, Yandex, Seznam, Naver, and partner engines immediately when `{key}.txt` is live.
   - **Baidu**: Only Normal Push (`data.zz.baidu.com`) has a public REST API (max 2,000 URLs/request, dynamic `remain` quota). Fast Inclusion was retired and replaced by invite/VIP Fast Crawl. Index volume, traffic keywords, crawl frequency, AI traffic, and Baidu Index have no official public REST API—guide the user to Baidu Search Resource Console or capture a user-triggered snapshot via logged-in browser. Always note `site:` counts are rough estimates.
   - **Cloudflare**: `httpRequestsAdaptiveGroups` keeps >=31 days with ABR sampling; free plans match crawlers by User-Agent, while Bot Management plans verify Detection IDs. Distinguish **Search / AI-Search bots** (OAI-SearchBot, Claude-SearchBot, PerplexityBot, Googlebot, Bingbot, Baiduspider) from **AI-Training bots** (GPTBot, ClaudeBot, CCBot, Bytespider, Google-Extended).
4. **Safe Fix Loop (Spec -> Audit -> Patch -> Re-verify)**:
   - Never silently rewrite or shrink primary content pages. Keep edits additive and compare word count before/after.
   - Do not promote `llms.txt` or question-style H2 rewrites as guaranteed ranking factors; frame `llms.txt` as agent readability hygiene and focus on verifiable crawlability, canonicals, structured data, answer-first clarity, and entity signals.
   - After applying code fixes in a bound local repo, re-run `seo_check_local_repo` or `seo_audit_site` to confirm the failing check now passes.

## Recommended Tool Sequence

- **Interactive beginner setup & full configuration**: Use `@skill:seo-geo-observatory-setup` and the configuration tools (`seo_manage_brands_sites`, `seo_configure_connections`, `seo_manage_geo_prompts`, `seo_record_baidu_snapshot`) so the user never has to manually edit tokens, JSON, or CWD paths. Prefer `seo_manage_brands_sites(action="list_workspace_projects")` (Vetta sidebar projects from `ctx.projects`) and directory grants from `ctx.fs.pickDirectory` for repo binding. For Google Search Console, offer `seo_configure_connections(action="connect_google_oauth")` (host-managed OAuth; the user supplies their own Google OAuth client id/secret) alongside service account / gcloud ADC.
- **Background watch**: The plugin registers host-scheduled tasks on its own (by default audit every 6h, platform refresh every 12h; the user changes the timing or turns them off in the workbench's Background tasks tab) with system notifications that deep-link to the affected site and tab; do not promise monitoring while Vetta is closed.
- **New site or full checkup**: `seo_audit_site` (zero-config deterministic SEO + GEO audit + diff vs previous run).
- **Cross-engine dashboard check**: `seo_observatory_overview` (GSC + Bing + Baidu + Cloudflare + CWV + alerts + quotas).
- **Crawler & AI bot traffic diagnosis**: `seo_crawler_radar` (Cloudflare GraphQL breakdown of Search vs AI-Search vs AI-Training bots, 4xx/5xx, cache hit ratio, top paths).
- **Single URL indexing investigation**: `seo_inspect_url` (combines live HTTP/robots/canonical check with GSC URL Inspection and Bing URL Info when connected).
- **Publishing & pushing URLs**: `seo_push_urls` (supports IndexNow, Bing URL batch, Baidu Normal Push, and GSC Sitemap; always report per-channel status and remaining quota).
- **Brand AI visibility sampling**: `geo_probe_visibility` (runs brand prompt clusters against selected models and verifies cited URLs).
- **Local codebase SEO/GEO inspection**: `seo_check_local_repo` (inspects bound repo for `robots.txt`, `sitemap`, `llms.txt`, JSON-LD templates, and meta configuration).
- **Entity discoverability (findability by keyword, beyond websites)**:
  - `seo_scan_discoverability`: scan a Vetta workspace/marketplace repo, tracked sites/brands, and saved entities for whether they can be found by keywords like `mcp`, `geo`, `skill`, or `蜂巢`; returns matched entities, gaps, placement tips, and `hostCatalog` — the real Vetta Abilities search (`ctx.abilities.list`) with `matchedFields`. Host search is a plain case-insensitive substring over slug / name / description / tags only: `keywords` and `aliases` never participate, and results follow the current interface language. Never tell users that adding an alias or keyword makes an ability searchable — put keywords into the description or tags.
  - `seo_audit_entity_discoverability`: audit a single agent / skill / plugin / MCP / site / package — keyword coverage across name, aliases, description, tags and docs; readiness across Vetta marketplace, skill picker, web search, AI answers, MCP registry and package registry; deterministic score and exact placement plan. Accepts `entityId` from a scan, a public `url`, or ad-hoc metadata.
  - `seo_manage_discoverability_entities`: list / upsert / delete saved custom entities (for example a new agent capability that should be found by keyword `mcp`).
  - When a capability is missing a keyword: recommend putting the keyword in `description`, `tags`, and `aliases` (plus docs), never as a type suffix in the display name per Vetta marketplace naming rules.
