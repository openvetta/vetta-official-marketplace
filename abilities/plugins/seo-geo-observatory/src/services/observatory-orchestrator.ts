import type { PluginContext } from "@vetta-org/plugin-sdk";
import type { ObservatoryStore } from "../domain/observatory-store";
import type {
  PushChannel,
  PushRecord,
  SiteObservatorySnapshot,
  SiteProfile,
  SourceStamp,
} from "../domain/observatory-types";
import { pushBaiduNormalUrls } from "./baidu-provider";
import { fetchBingObservatorySlice, inspectBingUrlInfo, pushBingUrlBatch, pushIndexNowBatch } from "./bing-indexnow-provider";
import { fetchCloudflareCrawlerRadar } from "./cloudflare-provider";
import {
  fetchGoogleSearchConsoleSlice,
  fetchPerformanceSlice,
  inspectGoogleUrl,
  submitGoogleSitemap,
} from "./google-provider";
import { fetchTextSafe } from "./safe-http-client";

export async function refreshSiteObservatory(
  ctx: PluginContext,
  store: ObservatoryStore,
  site: SiteProfile,
  options?: { rangeDays?: number; cloudflareWindowHours?: number; includePerformance?: boolean },
): Promise<SiteObservatorySnapshot> {
  const sources: SourceStamp[] = [];
  const patch: Partial<SiteObservatorySnapshot> = {};

  const [
    googleSa,
    googleOAuth,
    psiKey,
    bingKey,
    baiduToken,
    cfToken,
  ] = await Promise.all([
    store.getSecret(site.id, "google.serviceAccountJson"),
    store.getSecret(site.id, "google.oauthAccessToken"),
    store.getSecret(site.id, "google.psiApiKey"),
    store.getSecret(site.id, "bing.apiKey"),
    store.getSecret(site.id, "baidu.pushToken"),
    store.getSecret(site.id, "cloudflare.apiToken"),
  ]);

  const tasks: Array<Promise<void>> = [];

  if (site.connections.google?.siteUrl) {
    tasks.push(
      fetchGoogleSearchConsoleSlice(
        ctx,
        site.connections.google,
        { serviceAccountJson: googleSa, oauthAccessToken: googleOAuth },
        options?.rangeDays ?? 28,
      ).then((slice) => {
        patch.google = slice;
        sources.push({
          block: "google",
          source: site.connections.google?.authMode === "gcloud-adc" ? "cli" : "api",
          capturedAt: slice.fetchedAt,
        });
      }),
    );
  }

  if (site.connections.bing?.siteUrl || site.connections.bing?.indexNowKey) {
    tasks.push(
      fetchBingObservatorySlice(
        ctx,
        site.connections.bing ?? { siteUrl: site.primaryUrl },
        site.primaryUrl,
        bingKey,
      ).then((slice) => {
        patch.bing = slice;
        sources.push({ block: "bing", source: "api", capturedAt: slice.fetchedAt });
      }),
    );
  }

  if (site.connections.baidu) {
    const existingBaidu = store.getState().snapshots[site.id]?.baidu;
    patch.baidu = {
      fetchedAt: new Date().toISOString(),
      pushConfigured: Boolean(baiduToken),
      lastRemain: existingBaidu?.lastRemain,
      lastSuccess: existingBaidu?.lastSuccess,
      fastCrawlEligible: site.connections.baidu.fastCrawlEligible,
      consoleSnapshot: existingBaidu?.consoleSnapshot,
    };
    if (existingBaidu?.consoleSnapshot) {
      sources.push({
        block: "baidu",
        source: existingBaidu.consoleSnapshot.source === "browser-capture" ? "browser-capture" : "manual",
        capturedAt: existingBaidu.consoleSnapshot.capturedAt,
      });
    }
  }

  if (site.connections.cloudflare?.zoneId && cfToken) {
    tasks.push(
      fetchCloudflareCrawlerRadar(
        ctx,
        site.connections.cloudflare,
        cfToken,
        options?.cloudflareWindowHours ?? 168,
      ).then((slice) => {
        patch.cloudflare = slice;
        sources.push({ block: "cloudflare", source: "api", capturedAt: slice.fetchedAt });
      }),
    );
  }

  if (options?.includePerformance !== false) {
    tasks.push(
      fetchPerformanceSlice(ctx, site.primaryUrl, { psiApiKey: psiKey, strategy: "mobile" }).then((slice) => {
        patch.performance = slice;
        sources.push({ block: "performance", source: "api", capturedAt: slice.fetchedAt });
      }),
    );
  }

  await Promise.all(tasks);
  patch.sources = sources;
  return store.saveObservatorySnapshot(site.id, patch);
}

export async function pushUrlsMultiChannel(
  ctx: PluginContext,
  store: ObservatoryStore,
  site: SiteProfile,
  urls: string[],
  channels: PushChannel[],
): Promise<PushRecord[]> {
  const cleanUrls = urls
    .map((u) => u.trim())
    .filter((u) => /^https?:\/\//i.test(u));

  if (cleanUrls.length === 0) {
    throw new Error("Provide at least one valid http(s) URL.");
  }

  const results: PushRecord[] = [];

  for (const channel of channels) {
    if (channel === "indexnow") {
      const key = site.connections.bing?.indexNowKey;
      if (!key) {
        results.push({
          id: `push-${Date.now()}-indexnow`,
          siteId: site.id,
          channel,
          at: new Date().toISOString(),
          urlCount: cleanUrls.length,
          sampleUrls: cleanUrls.slice(0, 5),
          status: "skipped",
          message: "IndexNow key is not configured for this site.",
        });
      } else {
        results.push(
          await pushIndexNowBatch(
            ctx,
            site.id,
            site.primaryUrl,
            key,
            cleanUrls,
            site.connections.bing?.indexNowKeyLocation,
          ),
        );
      }
    } else if (channel === "bing-submit") {
      const bingKey = await store.getSecret(site.id, "bing.apiKey");
      if (!bingKey || !site.connections.bing?.siteUrl) {
        results.push({
          id: `push-${Date.now()}-bing`,
          siteId: site.id,
          channel,
          at: new Date().toISOString(),
          urlCount: cleanUrls.length,
          sampleUrls: cleanUrls.slice(0, 5),
          status: "skipped",
          message: "Bing Webmaster API key or siteUrl not configured.",
        });
      } else {
        results.push(await pushBingUrlBatch(ctx, site.id, site.connections.bing.siteUrl, bingKey, cleanUrls));
      }
    } else if (channel === "baidu-urls") {
      const baiduToken = await store.getSecret(site.id, "baidu.pushToken");
      const baiduSite = site.connections.baidu?.site || site.primaryUrl;
      if (!baiduToken) {
        results.push({
          id: `push-${Date.now()}-baidu`,
          siteId: site.id,
          channel,
          at: new Date().toISOString(),
          urlCount: cleanUrls.length,
          sampleUrls: cleanUrls.slice(0, 5),
          status: "skipped",
          message: "Baidu push token is not configured.",
        });
      } else {
        const rec = await pushBaiduNormalUrls(ctx, site.id, baiduSite, baiduToken, cleanUrls);
        results.push(rec);
        if (typeof rec.remainQuota === "number") {
          const existing = store.getState().snapshots[site.id]?.baidu;
          await store.saveObservatorySnapshot(site.id, {
            baidu: {
              fetchedAt: rec.at,
              pushConfigured: true,
              lastRemain: rec.remainQuota,
              lastSuccess: rec.successCount,
              fastCrawlEligible: existing?.fastCrawlEligible,
              consoleSnapshot: existing?.consoleSnapshot,
            },
          });
        }
      }
    } else if (channel === "gsc-sitemap") {
      const googleCfg = site.connections.google;
      if (!googleCfg) {
        results.push({
          id: `push-${Date.now()}-gsc`,
          siteId: site.id,
          channel,
          at: new Date().toISOString(),
          urlCount: 1,
          sampleUrls: cleanUrls.slice(0, 1),
          status: "skipped",
          message: "Google Search Console is not configured.",
        });
      } else {
        const [sa, oauth] = await Promise.all([
          store.getSecret(site.id, "google.serviceAccountJson"),
          store.getSecret(site.id, "google.oauthAccessToken"),
        ]);
        const sitemapUrl = cleanUrls[0];
        try {
          const submitted = await submitGoogleSitemap(
            ctx,
            googleCfg,
            { serviceAccountJson: sa, oauthAccessToken: oauth },
            sitemapUrl,
          );
          results.push({
            id: `push-${Date.now()}-gsc`,
            siteId: site.id,
            channel,
            at: new Date().toISOString(),
            urlCount: 1,
            sampleUrls: [sitemapUrl],
            status: submitted.ok ? "ok" : "error",
            statusCode: submitted.status,
            successCount: submitted.ok ? 1 : 0,
            message: submitted.message,
          });
        } catch (error) {
          results.push({
            id: `push-${Date.now()}-gsc`,
            siteId: site.id,
            channel,
            at: new Date().toISOString(),
            urlCount: 1,
            sampleUrls: [sitemapUrl],
            status: "error",
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }
  }

  await store.appendPushRecords(results);
  return results;
}

export async function inspectUrlAcrossEngines(
  ctx: PluginContext,
  store: ObservatoryStore,
  site: SiteProfile,
  targetUrl: string,
): Promise<{
  url: string;
  liveHttp: { status: number; xRobotsTag?: string; contentType?: string };
  google?: Awaited<ReturnType<typeof inspectGoogleUrl>> | { error: string };
  bing?: Record<string, unknown> | { error: string };
}> {
  const [live, googleSa, googleOAuth, bingKey] = await Promise.all([
    fetchTextSafe(ctx, targetUrl, undefined, 12_000),
    store.getSecret(site.id, "google.serviceAccountJson"),
    store.getSecret(site.id, "google.oauthAccessToken"),
    store.getSecret(site.id, "bing.apiKey"),
  ]);

  const xRobotsTag = Object.entries(live.headers).find(([k]) => k.toLowerCase() === "x-robots-tag")?.[1];
  const contentType = Object.entries(live.headers).find(([k]) => k.toLowerCase() === "content-type")?.[1];

  let googleResult: Awaited<ReturnType<typeof inspectGoogleUrl>> | { error: string } | undefined;
  if (site.connections.google?.siteUrl) {
    try {
      googleResult = await inspectGoogleUrl(
        ctx,
        site.connections.google,
        { serviceAccountJson: googleSa, oauthAccessToken: googleOAuth },
        targetUrl,
      );
      const existingGoogle = store.getState().snapshots[site.id]?.google;
      if (existingGoogle) {
        await store.saveObservatorySnapshot(site.id, {
          google: {
            ...existingGoogle,
            inspectedUrls: [
              googleResult,
              ...existingGoogle.inspectedUrls.filter((u) => u.url !== targetUrl),
            ].slice(0, 30),
          },
        });
      }
    } catch (error) {
      googleResult = { error: error instanceof Error ? error.message : String(error) };
    }
  }

  let bingResult: Record<string, unknown> | { error: string } | undefined;
  if (site.connections.bing?.siteUrl && bingKey) {
    try {
      bingResult = await inspectBingUrlInfo(ctx, site.connections.bing.siteUrl, targetUrl, bingKey);
    } catch (error) {
      bingResult = { error: error instanceof Error ? error.message : String(error) };
    }
  }

  return {
    url: targetUrl,
    liveHttp: { status: live.status, xRobotsTag, contentType },
    google: googleResult,
    bing: bingResult,
  };
}
