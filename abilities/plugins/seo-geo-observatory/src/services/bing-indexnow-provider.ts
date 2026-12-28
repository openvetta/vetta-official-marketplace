import type { PluginContext } from "@vetta-org/plugin-sdk";
import type { BingConnectionConfig, BingObservatorySlice, PushRecord } from "../domain/observatory-types";
import { fetchTextSafe, safeNetworkRequest } from "./safe-http-client";

const BING_API_BASE = "https://ssl.bing.com/webmaster/api.svc/json";

function parseBingDate(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const match = raw.match(/\/Date\((\d+)/);
  if (match) {
    return new Date(Number(match[1])).toISOString().slice(0, 10);
  }
  return raw.slice(0, 10);
}

async function bingGet<T>(ctx: PluginContext, method: string, apiKey: string, params: Record<string, string>): Promise<T> {
  const query = new URLSearchParams({ apikey: apiKey, ...params }).toString();
  const res = await safeNetworkRequest<{ d?: T; Message?: string; ErrorCode?: number }>(ctx, {
    url: `${BING_API_BASE}/${method}?${query}`,
    method: "GET",
    responseType: "json",
  });
  if (!res.ok) {
    throw new Error(`Bing ${method} HTTP ${res.status}: ${res.body?.Message ?? res.statusText}`);
  }
  return (res.body?.d ?? res.body) as T;
}

async function bingPost<T>(ctx: PluginContext, method: string, apiKey: string, payload: Record<string, unknown>): Promise<T> {
  const res = await safeNetworkRequest<{ d?: T; Message?: string; ErrorCode?: number }>(ctx, {
    url: `${BING_API_BASE}/${method}?apikey=${encodeURIComponent(apiKey)}`,
    method: "POST",
    body: { type: "json", value: payload },
    responseType: "json",
  });
  if (!res.ok) {
    throw new Error(`Bing ${method} HTTP ${res.status}: ${res.body?.Message ?? res.statusText}`);
  }
  return (res.body?.d ?? res.body) as T;
}

export async function verifyIndexNowKeyFile(
  ctx: PluginContext,
  primaryUrl: string,
  key: string,
  customLocation?: string,
): Promise<{ verified: boolean; location: string; status: number }> {
  const origin = new URL(primaryUrl).origin;
  const location = customLocation?.trim() || `${origin}/${key}.txt`;
  const res = await fetchTextSafe(ctx, location, undefined, 10_000);
  const verified = res.status === 200 && res.body.trim() === key.trim();
  return { verified, location, status: res.status };
}

export async function fetchBingObservatorySlice(
  ctx: PluginContext,
  config: BingConnectionConfig,
  primaryUrl: string,
  apiKey?: string,
): Promise<BingObservatorySlice> {
  const fetchedAt = new Date().toISOString();

  let indexNow: BingObservatorySlice["indexNow"];
  if (config.indexNowKey) {
    const check = await verifyIndexNowKeyFile(ctx, primaryUrl, config.indexNowKey, config.indexNowKeyLocation);
    indexNow = {
      keyConfigured: true,
      keyFileVerified: check.verified,
      checkedAt: fetchedAt,
      keyLocation: check.location,
    };
  }

  if (!apiKey) {
    return {
      fetchedAt,
      totals: { clicks: 0, impressions: 0 },
      topQueries: [],
      topPages: [],
      crawlStats: [],
      indexNow,
      error: config.indexNowKey ? undefined : "Bing Webmaster API key is not configured.",
    };
  }

  try {
    const [queriesRaw, pagesRaw, crawlRaw, quotaRaw] = await Promise.all([
      bingGet<Array<Record<string, unknown>>>(ctx, "GetQueryStats", apiKey, { siteUrl: config.siteUrl }).catch(() => []),
      bingGet<Array<Record<string, unknown>>>(ctx, "GetPageStats", apiKey, { siteUrl: config.siteUrl }).catch(() => []),
      bingGet<Array<Record<string, unknown>>>(ctx, "GetCrawlStats", apiKey, { siteUrl: config.siteUrl }).catch(() => []),
      bingGet<{ DailyQuota?: number; MonthlyQuota?: number }>(ctx, "GetUrlSubmissionQuota", apiKey, {
        siteUrl: config.siteUrl,
      }).catch(() => undefined),
    ]);

    const topQueries = (Array.isArray(queriesRaw) ? queriesRaw : []).slice(0, 25).map((q) => ({
      query: String(q.Query ?? ""),
      clicks: Number(q.Clicks ?? 0),
      impressions: Number(q.Impressions ?? 0),
      avgPosition: q.AvgClickPosition !== undefined ? Number(q.AvgClickPosition) : undefined,
    }));

    const topPages = (Array.isArray(pagesRaw) ? pagesRaw : []).slice(0, 25).map((p) => ({
      page: String(p.Query ?? p.Url ?? ""),
      clicks: Number(p.Clicks ?? 0),
      impressions: Number(p.Impressions ?? 0),
    }));

    const crawlStats = (Array.isArray(crawlRaw) ? crawlRaw : []).slice(-30).map((c) => ({
      date: parseBingDate(c.Date),
      crawledPages: Number(c.CrawledPages ?? 0),
      crawlErrors: Number(c.CrawlErrors ?? 0),
      blockedByRobots: c.BlockedByRobotsTxt !== undefined ? Number(c.BlockedByRobotsTxt) : undefined,
    }));

    const clicks = topPages.reduce((s, p) => s + p.clicks, 0) || topQueries.reduce((s, q) => s + q.clicks, 0);
    const impressions =
      topPages.reduce((s, p) => s + p.impressions, 0) || topQueries.reduce((s, q) => s + q.impressions, 0);

    return {
      fetchedAt,
      totals: { clicks, impressions },
      topQueries,
      topPages,
      crawlStats,
      submissionQuota: quotaRaw
        ? {
            dailyQuota: Number(quotaRaw.DailyQuota ?? 0),
            monthlyQuota: Number(quotaRaw.MonthlyQuota ?? 0),
          }
        : undefined,
      indexNow,
    };
  } catch (error) {
    return {
      fetchedAt,
      totals: { clicks: 0, impressions: 0 },
      topQueries: [],
      topPages: [],
      crawlStats: [],
      indexNow,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function inspectBingUrlInfo(
  ctx: PluginContext,
  siteUrl: string,
  url: string,
  apiKey: string,
): Promise<Record<string, unknown>> {
  return bingGet<Record<string, unknown>>(ctx, "GetUrlInfo", apiKey, { siteUrl, url });
}

export async function pushIndexNowBatch(
  ctx: PluginContext,
  siteId: string,
  primaryUrl: string,
  key: string,
  urls: string[],
  keyLocation?: string,
): Promise<PushRecord> {
  const at = new Date().toISOString();
  const parsed = new URL(primaryUrl);
  const host = parsed.host;
  const effectiveLocation = keyLocation?.trim() || `${parsed.origin}/${key}.txt`;
  const batch = urls.slice(0, 10_000);

  try {
    const res = await safeNetworkRequest<string>(ctx, {
      url: "https://api.indexnow.org/indexnow",
      method: "POST",
      body: {
        type: "json",
        value: {
          host,
          key,
          keyLocation: effectiveLocation,
          urlList: batch,
        },
      },
      responseType: "text",
    });

    const ok = res.status === 200 || res.status === 202;
    return {
      id: `push-${Date.now()}-indexnow`,
      siteId,
      channel: "indexnow",
      at,
      urlCount: batch.length,
      sampleUrls: batch.slice(0, 5),
      status: ok ? "ok" : "error",
      statusCode: res.status,
      successCount: ok ? batch.length : 0,
      message:
        res.status === 200
          ? `IndexNow accepted ${batch.length} URL(s) (Bing/Yandex/Seznam/Naver).`
          : res.status === 202
            ? `IndexNow queued ${batch.length} URL(s); key validation pending.`
            : `IndexNow HTTP ${res.status}: ${res.body || res.statusText}`,
    };
  } catch (error) {
    return {
      id: `push-${Date.now()}-indexnow`,
      siteId,
      channel: "indexnow",
      at,
      urlCount: batch.length,
      sampleUrls: batch.slice(0, 5),
      status: "error",
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function pushBingUrlBatch(
  ctx: PluginContext,
  siteId: string,
  siteUrl: string,
  apiKey: string,
  urls: string[],
): Promise<PushRecord> {
  const at = new Date().toISOString();
  const batch = urls.slice(0, 500);
  try {
    const quota = await bingGet<{ DailyQuota?: number; MonthlyQuota?: number }>(ctx, "GetUrlSubmissionQuota", apiKey, {
      siteUrl,
    }).catch(() => undefined);

    if (quota && typeof quota.DailyQuota === "number" && quota.DailyQuota <= 0) {
      return {
        id: `push-${Date.now()}-bing`,
        siteId,
        channel: "bing-submit",
        at,
        urlCount: batch.length,
        sampleUrls: batch.slice(0, 5),
        status: "skipped",
        remainQuota: 0,
        message: "Bing daily URL submission quota is 0; use IndexNow instead.",
      };
    }

    await bingPost(ctx, "SubmitUrlBatch", apiKey, { siteUrl, urlList: batch });
    return {
      id: `push-${Date.now()}-bing`,
      siteId,
      channel: "bing-submit",
      at,
      urlCount: batch.length,
      sampleUrls: batch.slice(0, 5),
      status: "ok",
      statusCode: 200,
      successCount: batch.length,
      remainQuota: quota?.DailyQuota !== undefined ? Math.max(0, quota.DailyQuota - batch.length) : undefined,
      message: `Bing SubmitUrlBatch accepted ${batch.length} URL(s).`,
    };
  } catch (error) {
    return {
      id: `push-${Date.now()}-bing`,
      siteId,
      channel: "bing-submit",
      at,
      urlCount: batch.length,
      sampleUrls: batch.slice(0, 5),
      status: "error",
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
