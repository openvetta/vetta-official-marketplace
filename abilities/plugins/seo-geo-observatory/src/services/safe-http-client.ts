import type { PluginContext, PluginNetworkRequest, PluginNetworkResponse } from "@vetta-org/plugin-sdk";
import { buildDeterministicAuditRun, parseRobotsTxt } from "../domain/audit-engine";
import type { AuditRun } from "../domain/observatory-types";

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^0\.0\.0\.0$/,
  /^\[?::1\]?$/,
  /^\[?fe80:/i,
  /^\[?fc00:/i,
  /^\[?fd00:/i,
  /\.local$/i,
  /\.internal$/i,
];

const MAX_TEXT_BYTES = 2_000_000;
const MAX_REDIRECT_HOPS = 5;

export function assertPublicHttpUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported protocol: ${parsed.protocol}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (PRIVATE_HOST_PATTERNS.some((pattern) => pattern.test(host))) {
    throw new Error(`Blocked private or loopback host for SSRF safety: ${host}`);
  }
  return parsed;
}

export async function safeNetworkRequest<T = unknown>(
  ctx: PluginContext,
  request: PluginNetworkRequest,
): Promise<PluginNetworkResponse<T>> {
  assertPublicHttpUrl(request.url);
  if (!ctx.permissions.has("network.fetch")) {
    throw new Error("Missing network.fetch permission");
  }
  return ctx.network.request<T>({
    timeoutMs: 20_000,
    ...request,
  });
}

function headerValue(headers: Record<string, string> | undefined, name: string): string | undefined {
  if (!headers) return undefined;
  const match = Object.entries(headers).find(([key]) => key.toLowerCase() === name);
  return match?.[1];
}

export interface SafeTextResponse {
  status: number;
  body: string;
  headers: Record<string, string>;
  ok: boolean;
  /** Final URL reported by the host (after redirects when following). */
  url?: string;
  /** True when the body was cut at `maxBytes`. */
  truncated?: boolean;
}

async function requestText(
  ctx: PluginContext,
  url: string,
  options: { headers?: Record<string, string>; timeoutMs?: number; redirect?: "follow" | "manual" } = {},
): Promise<SafeTextResponse> {
  const res = await safeNetworkRequest<string>(ctx, {
    url,
    method: "GET",
    headers: options.headers,
    responseType: "text",
    timeoutMs: options.timeoutMs ?? 15_000,
    encoding: "auto",
    maxBytes: MAX_TEXT_BYTES,
    overflow: "truncate",
    ...(options.redirect ? { redirect: options.redirect } : {}),
  });
  return {
    status: res.status,
    body: typeof res.body === "string" ? res.body : String(res.body ?? ""),
    headers: res.headers ?? {},
    ok: res.ok,
    url: res.url,
    truncated: res.truncated,
  };
}

export async function fetchTextSafe(
  ctx: PluginContext,
  url: string,
  headers?: Record<string, string>,
  timeoutMs = 15_000,
): Promise<SafeTextResponse> {
  try {
    return await requestText(ctx, url, { headers, timeoutMs });
  } catch (error) {
    return {
      status: 0,
      body: error instanceof Error ? error.message : String(error),
      headers: {},
      ok: false,
    };
  }
}

/**
 * Follow redirects hop by hop with `redirect: "manual"`, recording each hop and
 * re-validating every `Location` against the SSRF blocklist before requesting it.
 */
async function fetchWithRedirectTrace(
  ctx: PluginContext,
  url: string,
  headers?: Record<string, string>,
  timeoutMs = 15_000,
): Promise<SafeTextResponse & { finalUrl: string; redirectHops: number }> {
  let currentUrl = url;
  let redirectHops = 0;

  for (let attempt = 0; attempt <= MAX_REDIRECT_HOPS; attempt += 1) {
    const res = await requestText(ctx, currentUrl, { headers, timeoutMs, redirect: "manual" });
    const isRedirect = res.status >= 300 && res.status < 400;
    const location = headerValue(res.headers, "location");
    if (isRedirect && location && redirectHops < MAX_REDIRECT_HOPS) {
      const nextUrl = new URL(location, currentUrl).toString();
      assertPublicHttpUrl(nextUrl);
      currentUrl = nextUrl;
      redirectHops += 1;
      continue;
    }
    return {
      ...res,
      finalUrl: res.url || currentUrl,
      redirectHops,
    };
  }

  // Unreachable: the loop returns once redirectHops reaches the cap.
  return { status: 0, body: "", headers: {}, ok: false, finalUrl: currentUrl, redirectHops };
}

const EDGE_PROBE_AGENTS: Array<{ token: string; ua: string }> = [
  { token: "Googlebot", ua: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" },
  { token: "Bingbot", ua: "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)" },
  { token: "OAI-SearchBot", ua: "OAI-SearchBot/1.0; +https://openai.com/searchbot" },
  { token: "PerplexityBot", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; PerplexityBot/1.0" },
  { token: "GPTBot", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2" },
  { token: "ClaudeBot", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ClaudeBot/1.0" },
];

export async function runLiveSiteAudit(
  ctx: PluginContext,
  siteId: string,
  targetUrl: string,
  options?: { probeEdgeBots?: boolean },
): Promise<AuditRun> {
  const startedAt = new Date().toISOString();
  const startMs = Date.now();
  const parsedUrl = assertPublicHttpUrl(targetUrl);
  const origin = parsedUrl.origin;

  const pageHeaders = {
    "User-Agent": "Mozilla/5.0 (compatible; VettaSEOObservatory/0.1; +https://openvetta.dev)",
    Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
  };

  const pageTrace = await fetchWithRedirectTrace(ctx, targetUrl, pageHeaders, 15_000).catch((error: unknown) => ({
    status: 0,
    body: error instanceof Error ? error.message : String(error),
    headers: {} as Record<string, string>,
    ok: false,
    finalUrl: targetUrl,
    redirectHops: 0,
  }));
  const pageRes = pageTrace;

  const [robotsRes, llmsRes, llmsFullRes] = await Promise.all([
    fetchTextSafe(ctx, `${origin}/robots.txt`),
    fetchTextSafe(ctx, `${origin}/llms.txt`),
    fetchTextSafe(ctx, `${origin}/llms-full.txt`, undefined, 10_000),
  ]);

  const parsedRobots = robotsRes.status >= 200 && robotsRes.status < 300 ? parseRobotsTxt(robotsRes.body) : null;
  const sitemapUrl = parsedRobots?.sitemaps[0] ?? `${origin}/sitemap.xml`;
  const sitemapRes = await fetchTextSafe(ctx, sitemapUrl, undefined, 12_000);

  // Sample up to 3 links inside llms.txt to verify HTTP 200 reachability
  let llmsSampleLinks = { checked: 0, reachable: 0 };
  if (llmsRes.status >= 200 && llmsRes.status < 300 && llmsRes.body) {
    const urls = [...llmsRes.body.matchAll(/\[[^\]]+\]\((https?:\/\/[^)\s]+)\)/g)]
      .map((m) => m[1])
      .slice(0, 3);
    if (urls.length > 0) {
      const checks = await Promise.all(urls.map((u) => fetchTextSafe(ctx, u, undefined, 8_000)));
      llmsSampleLinks = {
        checked: urls.length,
        reachable: checks.filter((c) => c.status >= 200 && c.status < 400).length,
      };
    }
  }

  // Optional edge WAF probe with representative Search & AI Bot User-Agents
  const edgeCrawlerProbes: Record<string, { statusCode: number; blocked: boolean }> = {};
  if (options?.probeEdgeBots !== false) {
    const probeResults = await Promise.all(
      EDGE_PROBE_AGENTS.map(async (agent) => {
        const res = await fetchTextSafe(ctx, targetUrl, { "User-Agent": agent.ua }, 8_000);
        const challenge =
          res.status === 403 ||
          res.status === 429 ||
          /cf-browser-verification|just a moment|attention required/i.test(res.body.slice(0, 2500));
        return { token: agent.token, statusCode: res.status, blocked: challenge };
      }),
    );
    for (const p of probeResults) {
      if (p.statusCode > 0) {
        edgeCrawlerProbes[p.token] = { statusCode: p.statusCode, blocked: p.blocked };
      }
    }
  }

  const finishedAt = new Date().toISOString();
  return buildDeterministicAuditRun({
    siteId,
    url: targetUrl,
    finalUrl: pageRes.finalUrl,
    statusCode: pageRes.status,
    redirectHops: pageRes.redirectHops,
    headers: pageRes.headers,
    html: pageRes.body,
    robotsTxtStatus: robotsRes.status,
    robotsTxtBody: robotsRes.body,
    sitemapStatus: sitemapRes.status,
    sitemapBody: sitemapRes.body,
    llmsTxtStatus: llmsRes.status,
    llmsTxtBody: llmsRes.body,
    llmsFullExists: llmsFullRes.status >= 200 && llmsFullRes.status < 300 && llmsFullRes.body.trim().length > 0,
    llmsSampleLinks,
    edgeCrawlerProbes,
    durationMs: Date.now() - startMs,
    startedAt,
    finishedAt,
  });
}
