# SEO & GEO Observatory

Multi-brand, multi-site SEO & GEO observatory plugin for Vetta Desktop.

## Architecture

- **Domain Model**: `Brand -> Site` hierarchy where `Site` is the first-class operational unit (with optional local codebase `repoBinding`), and `Brand` aggregates shared GEO context (aliases, competitors, prompt clusters, AI visibility probes).
- **Deterministic Layer vs Sampled Layer**:
  - Deterministic `SEO Health` and `GEO Readiness` scores are computed purely from HTTP responses, headers, `robots.txt`, 20 Search/AI crawlers, `sitemap.xml`, HTML structure, JSON-LD, and `llms.txt` v2.1.
  - Non-deterministic GEO visibility probes use Vetta's `ctx.ai.complete` + `ModelPicker`, archive full raw answers, and HTTP-200 verify every cited URL.
- **Host integrations** (Plugin API `^2.23.0`):
  - **Background tasks**: `ctx.schedule.register` — audit sweep (default 6-hourly) and platform refresh (default 12-hourly). Timing lives in the plugin's `scheduleSettings` state and is applied by re-registering the same task id; the host's own on/off switch stays authoritative and read-only for the plugin. Runs come with system notifications (`ctx.ui.notify({ system: true })`) that deep-link into the workspace view via `openView` / `openWorkspaceView(viewId, { params })`.
  - **OAuth**: `ctx.connections` + `plugin.json#providers.oauth` (Google Search Console, user-supplied client id/secret) with automatic token refresh; service accounts and manual tokens remain available.
  - **Projects & folders**: `ctx.projects` / `ctx.spaces` for Vetta sidebar projects, `ctx.fs.pickDirectory` grants (`grantId` persisted in `repoBinding`) and `onDidChangeGrants`.
  - **Abilities catalog**: `ctx.abilities.list({ query })` powers real discoverability search with `matchedFields`.
  - **Storage**: `ctx.storage.commit` / `readSnapshot` / `onDidChange` for atomic writes and cross-window sync.
  - **Network**: `redirect: "manual"` for full redirect-trace audits plus `encoding: "auto"`, `maxBytes` and `overflow: "truncate"`.
  - **Optional CLIs**: `providers.cli` + `ctx.cliProviders` (lighthouse, wrangler: probe / install on demand / run).
- **Native Platform Adapters** (stored encrypted in `ctx.secrets`):
  - **Google**: Search Console API (host OAuth connection, Service Account RS256 JWT via WebCrypto, OAuth Access Token, or local `gcloud` ADC), URL Inspection API, Sitemaps API, PageSpeed Insights v5, and CrUX API.
  - **Bing & IndexNow**: Bing Webmaster JSON API (`GetQueryStats`, `GetPageStats`, `GetCrawlStats`, `GetUrlInfo`, `GetUrlSubmissionQuota`, `SubmitUrlBatch`) and IndexNow key verification + batch submission.
  - **Baidu**: Normal Push (`data.zz.baidu.com/urls`) via `curl` (`text/plain`) with dynamic `remain` tracking, plus official Search Resource Console & Baidu Index deep links and timestamped snapshot recording.
  - **Cloudflare**: Zone auto-discovery, GraphQL Analytics (`httpRequestsAdaptiveGroups`) real Search & AI crawler radar, and `/ai-audit/robots` managed robots inspection.

## Development

```bash
cd abilities/plugins/seo-geo-observatory
npm install
npm run check
npm test
npm run build
npm run install:vetta
```
