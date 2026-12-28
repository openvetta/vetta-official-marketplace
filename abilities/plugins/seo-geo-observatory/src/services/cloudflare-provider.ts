import type { PluginContext } from "@vetta-org/plugin-sdk";
import { classifyUserAgent, getAllCloudflareDetectionIds } from "../domain/ai-crawlers";
import type {
  CloudflareConnectionConfig,
  CloudflareCrawlerSeries,
  CloudflareObservatorySlice,
} from "../domain/observatory-types";
import { safeNetworkRequest } from "./safe-http-client";

const CF_API = "https://api.cloudflare.com/client/v4";

export async function discoverCloudflareZones(
  ctx: PluginContext,
  apiToken: string,
  domain?: string,
): Promise<Array<{ id: string; name: string; accountId?: string; plan?: string }>> {
  const qs = domain ? `?name=${encodeURIComponent(domain)}&per_page=20` : "?per_page=20";
  const res = await safeNetworkRequest<{
    success?: boolean;
    result?: Array<{ id: string; name: string; account?: { id: string }; plan?: { name: string } }>;
    errors?: Array<{ message: string }>;
  }>(ctx, {
    url: `${CF_API}/zones${qs}`,
    method: "GET",
    headers: { Authorization: `Bearer ${apiToken}` },
    responseType: "json",
  });
  if (!res.ok || !res.body?.success) {
    throw new Error(`Cloudflare zones query failed: ${res.body?.errors?.[0]?.message ?? `HTTP ${res.status}`}`);
  }
  return (res.body.result ?? []).map((z) => ({
    id: z.id,
    name: z.name,
    accountId: z.account?.id,
    plan: z.plan?.name,
  }));
}

interface GraphqlGroupRow {
  count?: number;
  sum?: { edgeResponseBytes?: number };
  dimensions?: {
    userAgent?: string;
    edgeResponseStatus?: number;
    cacheStatus?: string;
    clientRequestPath?: string;
  };
}

export async function fetchCloudflareCrawlerRadar(
  ctx: PluginContext,
  config: CloudflareConnectionConfig,
  apiToken: string,
  windowHours = 168,
): Promise<CloudflareObservatorySlice> {
  const fetchedAt = new Date().toISOString();
  const end = new Date().toISOString();
  const start = new Date(Date.now() - windowHours * 3_600_000).toISOString();

  const botFilter = config.hasBotManagement
    ? `botDetectionIds_hasany: [${getAllCloudflareDetectionIds().join(", ")}]`
    : `userAgent_like: "%bot%"`;

  // Query both general *bot* and Baiduspider / Bytespider / Perplexity / Claude / OAI via broad eyeball filter
  const query = `
    query CrawlerRadar($zoneTag: string!, $start: Time!, $end: Time!) {
      viewer {
        zones(filter: { zoneTag: $zoneTag }) {
          bots: httpRequestsAdaptiveGroups(
            filter: {
              datetime_geq: $start
              datetime_leq: $end
              requestSource: "eyeball"
              OR: [
                { ${botFilter} }
                { userAgent_like: "%Baiduspider%" }
                { userAgent_like: "%Bytespider%" }
                { userAgent_like: "%ChatGPT-User%" }
                { userAgent_like: "%Claude-User%" }
                { userAgent_like: "%Perplexity-User%" }
                { userAgent_like: "%meta-externalagent%" }
              ]
            }
            limit: 1500
            orderBy: [count_DESC]
          ) {
            count
            sum { edgeResponseBytes }
            dimensions {
              userAgent
              edgeResponseStatus
              cacheStatus
              clientRequestPath
            }
          }
        }
      }
    }
  `;

  try {
    const [gqlRes, robotsRes] = await Promise.all([
      safeNetworkRequest<{
        data?: { viewer?: { zones?: Array<{ bots?: GraphqlGroupRow[] }> } };
        errors?: Array<{ message: string }>;
      }>(ctx, {
        url: `${CF_API}/graphql`,
        method: "POST",
        headers: { Authorization: `Bearer ${apiToken}` },
        body: {
          type: "json",
          value: {
            query,
            variables: { zoneTag: config.zoneId, start, end },
          },
        },
        responseType: "json",
        timeoutMs: 25_000,
      }),
      safeNetworkRequest<{
        success?: boolean;
        result?: { status?: number; sitemaps?: string[]; userAgents?: Record<string, unknown> };
      }>(ctx, {
        url: `${CF_API}/zones/${encodeURIComponent(config.zoneId)}/ai-audit/robots`,
        method: "GET",
        headers: { Authorization: `Bearer ${apiToken}` },
        responseType: "json",
        timeoutMs: 12_000,
      }).catch(() => null),
    ]);

    if (!gqlRes.ok || (gqlRes.body?.errors && gqlRes.body.errors.length > 0)) {
      throw new Error(gqlRes.body?.errors?.[0]?.message ?? `Cloudflare GraphQL HTTP ${gqlRes.status}`);
    }

    const rows = gqlRes.body?.data?.viewer?.zones?.[0]?.bots ?? [];
    const byCrawler = new Map<
      string,
      CloudflareCrawlerSeries & { cacheHits: number; totalCount: number }
    >();
    const byPath = new Map<string, { path: string; crawler: string; requests: number; bytes: number; status4xx5xx: number }>();

    let totalBotRequests = 0;
    let totalErrors = 0;

    for (const row of rows) {
      const ua = row.dimensions?.userAgent ?? "";
      const classified = classifyUserAgent(ua);
      if (!classified) continue;

      const count = Number(row.count ?? 0);
      const bytes = Number(row.sum?.edgeResponseBytes ?? 0);
      const status = Number(row.dimensions?.edgeResponseStatus ?? 200);
      const cacheStatus = (row.dimensions?.cacheStatus ?? "").toLowerCase();
      const path = row.dimensions?.clientRequestPath ?? "/";

      totalBotRequests += count;
      const isError = status >= 400;
      if (isError) totalErrors += count;

      const entry = byCrawler.get(classified.crawler) ?? {
        crawler: classified.crawler,
        vendor: classified.vendor,
        category: classified.category,
        requests: 0,
        bytes: 0,
        status2xx: 0,
        status3xx: 0,
        status4xx: 0,
        status5xx: 0,
        cacheHitRatio: 0,
        cacheHits: 0,
        totalCount: 0,
      };

      entry.requests += count;
      entry.bytes += bytes;
      entry.totalCount += count;
      if (status >= 200 && status < 300) entry.status2xx += count;
      else if (status >= 300 && status < 400) entry.status3xx += count;
      else if (status >= 400 && status < 500) entry.status4xx += count;
      else if (status >= 500) entry.status5xx += count;
      if (cacheStatus === "hit" || cacheStatus === "revalidated" || cacheStatus === "stale") {
        entry.cacheHits += count;
      }
      byCrawler.set(classified.crawler, entry);

      const pathKey = `${classified.crawler}::${path}`;
      const pathBucket = byPath.get(pathKey) ?? { path, crawler: classified.crawler, requests: 0, bytes: 0, status4xx5xx: 0 };
      pathBucket.requests += count;
      pathBucket.bytes += bytes;
      if (isError) pathBucket.status4xx5xx += count;
      byPath.set(pathKey, pathBucket);
    }

    const crawlers: CloudflareCrawlerSeries[] = [...byCrawler.values()]
      .map(({ cacheHits, totalCount, ...rest }) => ({
        ...rest,
        cacheHitRatio: totalCount > 0 ? Number((cacheHits / totalCount).toFixed(3)) : 0,
      }))
      .sort((a, b) => b.requests - a.requests);

    const sumCat = (cat: CloudflareCrawlerSeries["category"]) =>
      crawlers.filter((c) => c.category === cat).reduce((s, c) => s + c.requests, 0);

    const topPaths = [...byPath.values()].sort((a, b) => b.requests - a.requests).slice(0, 20);

    const robotsResult = robotsRes?.ok && robotsRes.body?.success ? robotsRes.body.result : undefined;
    const managedRobots = robotsResult
      ? {
          fetchedAt,
          status: robotsResult.status,
          sitemaps: Array.isArray(robotsResult.sitemaps) ? robotsResult.sitemaps : [],
          userAgentCount: robotsResult.userAgents ? Object.keys(robotsResult.userAgents).length : 0,
          hasContentSignals: JSON.stringify(robotsResult).toLowerCase().includes("content-signal"),
        }
      : undefined;

    return {
      fetchedAt,
      windowHours,
      zoneId: config.zoneId,
      zoneName: config.zoneName,
      sampled: true,
      totalBotRequests,
      searchBotRequests: sumCat("search"),
      aiSearchBotRequests: sumCat("ai-search"),
      aiTrainingBotRequests: sumCat("ai-training"),
      aiAgentBotRequests: sumCat("ai-agent"),
      errorRate: totalBotRequests > 0 ? Number((totalErrors / totalBotRequests).toFixed(4)) : 0,
      crawlers,
      topPaths,
      managedRobots,
    };
  } catch (error) {
    return {
      fetchedAt,
      windowHours,
      zoneId: config.zoneId,
      zoneName: config.zoneName,
      sampled: true,
      totalBotRequests: 0,
      searchBotRequests: 0,
      aiSearchBotRequests: 0,
      aiTrainingBotRequests: 0,
      aiAgentBotRequests: 0,
      errorRate: 0,
      crawlers: [],
      topPaths: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
