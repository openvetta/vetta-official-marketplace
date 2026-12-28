import type {
  AuditRun,
  ObservatoryAlert,
  PushRecord,
  QuotaState,
  SiteObservatorySnapshot,
} from "./observatory-types";

export function evaluateObservatoryHealth(input: {
  siteId: string;
  latestAudit?: AuditRun;
  snapshot?: Partial<SiteObservatorySnapshot>;
  recentPushes?: PushRecord[];
  dismissedAlertIds?: readonly string[];
}): { healthScore: number; alerts: ObservatoryAlert[]; quotas: QuotaState[] } {
  const { siteId, latestAudit, snapshot, recentPushes = [], dismissedAlertIds = [] } = input;
  const now = new Date().toISOString();
  const alerts: ObservatoryAlert[] = [];
  const quotas: QuotaState[] = [];
  const dismissed = new Set(dismissedAlertIds);

  const pushAlert = (alert: Omit<ObservatoryAlert, "dismissed">) => {
    if (dismissed.has(alert.id)) return;
    alerts.push({ ...alert, dismissed: false });
  };

  // Weighted components with proportional redistribution when a provider is disconnected
  const components: Array<{ weight: number; score: number }> = [];

  if (latestAudit) {
    components.push({ weight: 40, score: Math.round(latestAudit.seoScore * 0.55 + latestAudit.geoScore * 0.45) });

    if (latestAudit.hasBlocker) {
      const blockers = latestAudit.findings.filter((f) => f.status === "fail" && f.severity === "blocker");
      pushAlert({
        id: `alert-${siteId}-blocker`,
        siteId,
        severity: "critical",
        kind: "blocker-finding",
        title: `${blockers.length} blocker SEO/GEO issue(s) found`,
        detail: blockers.map((b) => b.title).join("; "),
        detectedAt: now,
      });
    }

    const blockedSearch = latestAudit.crawlerMatrix.filter(
      (c) => (c.category === "search" || c.category === "ai-search") && c.effectiveState !== "allowed",
    );
    if (blockedSearch.length > 0) {
      pushAlert({
        id: `alert-${siteId}-robots-search`,
        siteId,
        severity: "critical",
        kind: "robots-blocking-search",
        title: "Search or AI-Search crawlers are blocked",
        detail: blockedSearch.map((c) => `${c.token} (${c.effectiveState})`).join(", "),
        detectedAt: now,
      });
    }
  }

  // Cloudflare crawl health
  const cf = snapshot?.cloudflare;
  if (cf && !cf.error) {
    const okRatio = Math.max(0, Math.min(1, 1 - cf.errorRate));
    components.push({ weight: 25, score: Math.round(okRatio * 100) });

    if (cf.errorRate >= 0.08 && cf.totalBotRequests >= 20) {
      pushAlert({
        id: `alert-${siteId}-cf-errors`,
        siteId,
        severity: cf.errorRate >= 0.2 ? "critical" : "warn",
        kind: "4xx-5xx-spike",
        title: `Elevated crawler 4xx/5xx rate (${(cf.errorRate * 100).toFixed(1)}%)`,
        detail: `Cloudflare observed ${(cf.errorRate * 100).toFixed(1)}% error responses across ${cf.totalBotRequests} bot requests.`,
        detectedAt: now,
      });
    }
    if (cf.totalBotRequests > 0 && cf.aiTrainingBotRequests / cf.totalBotRequests > 0.65 && cf.aiTrainingBotRequests > 500) {
      pushAlert({
        id: `alert-${siteId}-cf-ai-spike`,
        siteId,
        severity: "info",
        kind: "ai-crawler-spike",
        title: "High AI training crawler share on Cloudflare",
        detail: `AI training bots accounted for ${Math.round((cf.aiTrainingBotRequests / cf.totalBotRequests) * 100)}% (${cf.aiTrainingBotRequests} reqs) of bot traffic.`,
        detectedAt: now,
      });
    }
  } else if (cf?.error) {
    pushAlert({
      id: `alert-${siteId}-cf-auth`,
      siteId,
      severity: "warn",
      kind: "auth-error",
      title: "Cloudflare connection error",
      detail: cf.error,
      detectedAt: now,
    });
  }

  // Google Search Console & Sitemaps
  const google = snapshot?.google;
  if (google && !google.error) {
    const sitemapErrors = google.sitemaps.reduce((sum, s) => sum + s.errors, 0);
    const sitemapScore = sitemapErrors === 0 ? 100 : Math.max(20, 100 - sitemapErrors * 20);
    components.push({ weight: 15, score: sitemapScore });

    if (sitemapErrors > 0) {
      pushAlert({
        id: `alert-${siteId}-gsc-sitemaps`,
        siteId,
        severity: "warn",
        kind: "sitemap-errors",
        title: `Google Search Console reported ${sitemapErrors} sitemap error(s)`,
        detail: google.sitemaps.filter((s) => s.errors > 0).map((s) => `${s.path} (${s.errors})`).join(", "),
        detectedAt: now,
      });
    }
    quotas.push({
      provider: "google",
      metric: "URL Inspection Daily Limit",
      used: google.inspectedUrls.length,
      limit: 2000,
      remaining: Math.max(0, 2000 - google.inspectedUrls.length),
      updatedAt: google.fetchedAt,
      note: "2,000 inspections/day/property",
    });
  } else if (google?.error) {
    pushAlert({
      id: `alert-${siteId}-google-auth`,
      siteId,
      severity: "warn",
      kind: "auth-error",
      title: "Google Search Console error",
      detail: google.error,
      detectedAt: now,
    });
  }

  // Bing & Baidu quotas
  const bing = snapshot?.bing;
  if (bing?.submissionQuota) {
    quotas.push({
      provider: "bing",
      metric: "Bing URL Daily Quota",
      remaining: bing.submissionQuota.dailyQuota,
      updatedAt: bing.fetchedAt,
      note: `Monthly remaining: ${bing.submissionQuota.monthlyQuota}`,
    });
    if (bing.submissionQuota.dailyQuota === 0) {
      pushAlert({
        id: `alert-${siteId}-bing-quota`,
        siteId,
        severity: "warn",
        kind: "push-quota-low",
        title: "Bing URL submission daily quota exhausted",
        detail: "Wait for quota reset or use IndexNow for instant Bing notification.",
        detectedAt: now,
      });
    }
  }

  const baidu = snapshot?.baidu;
  if (baidu && typeof baidu.lastRemain === "number") {
    quotas.push({
      provider: "baidu",
      metric: "Baidu Normal Push Remaining",
      remaining: baidu.lastRemain,
      updatedAt: baidu.fetchedAt,
      note: "Dynamic daily quota returned by data.zz.baidu.com",
    });
    if (baidu.lastRemain < 10) {
      pushAlert({
        id: `alert-${siteId}-baidu-quota`,
        siteId,
        severity: "warn",
        kind: "push-quota-low",
        title: `Baidu push quota nearly exhausted (${baidu.lastRemain} left)`,
        detail: "Prioritize only newly published canonical URLs.",
        detectedAt: now,
      });
    }
  }

  // Performance / Core Web Vitals
  const perf = snapshot?.performance;
  if (perf && !perf.error) {
    let perfScore = 80;
    if (perf.lighthouse) {
      perfScore = Math.round((perf.lighthouse.performance + perf.lighthouse.seo) / 2);
    }
    if (perf.crux) {
      const ratings = [perf.crux.lcpRating, perf.crux.inpRating, perf.crux.clsRating].filter(Boolean);
      const poorCount = ratings.filter((r) => r === "poor").length;
      if (poorCount > 0) {
        perfScore = Math.min(perfScore, 55);
        pushAlert({
          id: `alert-${siteId}-cwv-poor`,
          siteId,
          severity: "warn",
          kind: "cwv-regression",
          title: `${poorCount} Core Web Vitals metric(s) rated Poor in CrUX`,
          detail: `LCP: ${perf.crux.lcpP75Ms ?? "-"}ms, INP: ${perf.crux.inpP75Ms ?? "-"}ms, CLS: ${perf.crux.clsP75 ?? "-"}`,
          detectedAt: now,
        });
      }
    }
    components.push({ weight: 20, score: perfScore });
  }

  // Recent push failures
  const sitePushes = recentPushes.filter((p) => p.siteId === siteId).slice(0, 5);
  const failedPush = sitePushes.find((p) => p.status === "error");
  if (failedPush) {
    pushAlert({
      id: `alert-${siteId}-push-fail-${failedPush.channel}`,
      siteId,
      severity: "warn",
      kind: "push-failed",
      title: `Recent ${failedPush.channel} push failed`,
      detail: failedPush.message,
      detectedAt: failedPush.at,
    });
  }

  const totalWeight = components.reduce((s, c) => s + c.weight, 0);
  const healthScore =
    totalWeight > 0 ? Math.round(components.reduce((s, c) => s + c.score * c.weight, 0) / totalWeight) : 0;

  return { healthScore, alerts, quotas };
}
