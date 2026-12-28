import type { PluginContext } from "@vetta-org/plugin-sdk";
import type { PushRecord } from "../domain/observatory-types";

export interface ConsoleDeepLink {
  id: string;
  platform: "google" | "bing" | "baidu" | "cloudflare" | "trends";
  label: string;
  zhLabel: string;
  url: string;
  note?: string;
}

export function buildConsoleDeepLinks(domain: string, primaryUrl: string, cfAccountId?: string, cfZoneId?: string): ConsoleDeepLink[] {
  const encodedUrl = encodeURIComponent(primaryUrl);
  const encodedDomain = encodeURIComponent(`sc-domain:${domain}`);
  return [
    {
      id: "gsc-overview",
      platform: "google",
      label: "Google Search Console",
      zhLabel: "Google Search Console 控制台",
      url: `https://search.google.com/search-console?resource_id=${encodedDomain}`,
    },
    {
      id: "psi-web",
      platform: "google",
      label: "PageSpeed Insights",
      zhLabel: "PageSpeed Insights 测速",
      url: `https://pagespeed.web.dev/analysis?url=${encodedUrl}`,
    },
    {
      id: "google-trends",
      platform: "trends",
      label: "Google Trends",
      zhLabel: "Google Trends 搜索趋势",
      url: `https://trends.google.com/trends/explore?q=${encodeURIComponent(domain)}`,
      note: "Google Trends API is invite-only alpha; inspect via browser.",
    },
    {
      id: "bing-webmaster",
      platform: "bing",
      label: "Bing Webmaster Tools",
      zhLabel: "Bing 站长工具",
      url: "https://www.bing.com/webmasters",
    },
    {
      id: "baidu-push",
      platform: "baidu",
      label: "Baidu Normal Push",
      zhLabel: "百度普通收录",
      url: "https://ziyuan.baidu.com/linksubmit/index",
    },
    {
      id: "baidu-index",
      platform: "baidu",
      label: "Baidu Index Volume",
      zhLabel: "百度索引量",
      url: "https://ziyuan.baidu.com/indexs/index",
    },
    {
      id: "baidu-keywords",
      platform: "baidu",
      label: "Baidu Traffic & Keywords",
      zhLabel: "百度流量与关键词",
      url: "https://ziyuan.baidu.com/keywords/index",
    },
    {
      id: "baidu-crawl",
      platform: "baidu",
      label: "Baidu Crawl Frequency",
      zhLabel: "百度抓取频次",
      url: "https://ziyuan.baidu.com/pressure/index",
    },
    {
      id: "baidu-aiflow",
      platform: "baidu",
      label: "Baidu AI Traffic Analysis",
      zhLabel: "百度 AI 流量分析",
      url: "https://ziyuan.baidu.com/aiflow/index",
    },
    {
      id: "baidu-fastcrawl",
      platform: "baidu",
      label: "Baidu Fast Crawl (VIP)",
      zhLabel: "百度快速抓取（权益制）",
      url: "https://ziyuan.baidu.com/fastcrawl/index",
    },
    {
      id: "baidu-index-trends",
      platform: "trends",
      label: "Baidu Index (百度指数)",
      zhLabel: "百度指数",
      url: "https://index.baidu.com/v2/index.html",
      note: "No official public API; open in logged-in browser.",
    },
    {
      id: "cf-ai-crawl",
      platform: "cloudflare",
      label: "Cloudflare AI Crawl Control",
      zhLabel: "Cloudflare AI 爬虫控制",
      url:
        cfAccountId && cfZoneId
          ? `https://dash.cloudflare.com/${cfAccountId}/${cfZoneId}/ai`
          : "https://dash.cloudflare.com/?to=/:account/:zone/ai",
    },
  ];
}

export async function pushBaiduNormalUrls(
  ctx: PluginContext,
  siteId: string,
  baiduSite: string,
  token: string,
  urls: string[],
): Promise<PushRecord> {
  const at = new Date().toISOString();
  const batch = urls.slice(0, 2000);
  const endpoint = `http://data.zz.baidu.com/urls?site=${encodeURIComponent(baiduSite)}&token=${encodeURIComponent(token)}`;

  if (!ctx.permissions.has("agent.command.run")) {
    return {
      id: `push-${Date.now()}-baidu`,
      siteId,
      channel: "baidu-urls",
      at,
      urlCount: batch.length,
      sampleUrls: batch.slice(0, 5),
      status: "error",
      message: "Missing agent.command.run permission (required to send text/plain body via curl to data.zz.baidu.com).",
    };
  }

  try {
    const payload = batch.join("\n");
    const res = await ctx.command.run(
      "curl",
      [
        "-sS",
        "-X",
        "POST",
        "-H",
        "Content-Type: text/plain",
        "--data-binary",
        payload,
        "-w",
        "\n__HTTP_STATUS__:%{http_code}",
        endpoint,
      ],
      { timeoutMs: 20_000 },
    );

    if (res.exitCode !== 0) {
      return {
        id: `push-${Date.now()}-baidu`,
        siteId,
        channel: "baidu-urls",
        at,
        urlCount: batch.length,
        sampleUrls: batch.slice(0, 5),
        status: "error",
        message: `curl failed (exit ${res.exitCode}): ${res.stderr.trim() || "network error"}`,
      };
    }

    const markerIdx = res.stdout.lastIndexOf("__HTTP_STATUS__:");
    const rawBody = markerIdx >= 0 ? res.stdout.slice(0, markerIdx).trim() : res.stdout.trim();
    const statusCode = markerIdx >= 0 ? Number(res.stdout.slice(markerIdx + "__HTTP_STATUS__:".length).trim()) : 200;

    let parsed: {
      success?: number;
      remain?: number;
      not_same_site?: string[];
      not_valid?: string[];
      error?: number;
      message?: string;
    } = {};
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      parsed = { message: rawBody };
    }

    if (statusCode >= 200 && statusCode < 300 && typeof parsed.success === "number") {
      const rejected = (parsed.not_same_site?.length ?? 0) + (parsed.not_valid?.length ?? 0);
      return {
        id: `push-${Date.now()}-baidu`,
        siteId,
        channel: "baidu-urls",
        at,
        urlCount: batch.length,
        sampleUrls: batch.slice(0, 5),
        status: rejected > 0 ? "partial" : "ok",
        statusCode,
        successCount: parsed.success,
        remainQuota: parsed.remain,
        message: `Baidu accepted ${parsed.success} URL(s); remain quota: ${parsed.remain ?? "unknown"}${rejected > 0 ? `; rejected: ${rejected}` : ""}.`,
      };
    }

    return {
      id: `push-${Date.now()}-baidu`,
      siteId,
      channel: "baidu-urls",
      at,
      urlCount: batch.length,
      sampleUrls: batch.slice(0, 5),
      status: "error",
      statusCode,
      message: `Baidu API error (${statusCode}): ${parsed.message ?? rawBody}`,
    };
  } catch (error) {
    return {
      id: `push-${Date.now()}-baidu`,
      siteId,
      channel: "baidu-urls",
      at,
      urlCount: batch.length,
      sampleUrls: batch.slice(0, 5),
      status: "error",
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
