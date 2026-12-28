import { useTranslation } from "@vetta-org/plugin-sdk";
import { SettingRow, SettingSection } from "@vetta-org/theme-ui/plugin-ui";
import { Button } from "@vetta-org/ui";
import type {
  AuditRun,
  BrandProfile,
  GeoProbeRun,
  ObservatoryAlert,
  SiteObservatorySnapshot,
  SiteProfile,
} from "../../../domain/observatory-types";
import type { GuidedSetupFocus } from "../../../services/agent-handoff-service";
import { MetricTile } from "../../../shared/components/metric-tile";
import { StatusDot } from "../../../shared/components/status-dot";
import {
  formatCompactNumber,
  formatMs,
  formatPercent,
  formatRelativeTimestamp,
} from "../../../shared/formatters/metric-formatters";

export interface OverviewDashboardProps {
  brand: BrandProfile | null;
  site: SiteProfile;
  latestAudit?: AuditRun;
  snapshot?: SiteObservatorySnapshot;
  brandProbes: GeoProbeRun[];
  busyRefresh: boolean;
  busyAudit: boolean;
  onRefreshAll: () => void;
  onRunAudit: () => void;
  onNavigateTab: (tab: "audit" | "searchPush" | "crawlerRadar" | "geoLab" | "connections") => void;
  onStartGuidedSetup: (focus: GuidedSetupFocus) => void;
  onInvestigateAlert: (alert: ObservatoryAlert) => void;
  onDismissAlert: (alertId: string) => void;
}

export function OverviewDashboard({
  brand,
  site,
  latestAudit,
  snapshot,
  brandProbes,
  busyRefresh,
  busyAudit,
  onRefreshAll,
  onRunAudit,
  onNavigateTab,
  onStartGuidedSetup,
  onInvestigateAlert,
  onDismissAlert,
}: OverviewDashboardProps) {
  const { t } = useTranslation();

  const google = snapshot?.google;
  const bing = snapshot?.bing;
  const baidu = snapshot?.baidu;
  const cf = snapshot?.cloudflare;
  const perf = snapshot?.performance;

  const mentionRate =
    brandProbes.length > 0 ? brandProbes.filter((p) => p.brandMentioned).length / brandProbes.length : null;
  const verifiedCitations = brandProbes.reduce(
    (sum, p) => sum + p.citations.filter((c) => c.reachable && c.isOwnDomain).length,
    0,
  );
  const seoFailed = latestAudit ? latestAudit.findings.filter((f) => f.domain === "seo" && f.status === "fail").length : 0;
  const healthValue = snapshot
    ? snapshot.healthScore
    : latestAudit
      ? Math.round((latestAudit.seoScore + latestAudit.geoScore) / 2)
      : null;

  const hasUnconfiguredPlatforms =
    !site.connections.cloudflare?.zoneId ||
    !site.connections.google?.siteUrl ||
    (!site.connections.bing?.hasApiKey && !site.connections.bing?.indexNowKey) ||
    !site.connections.baidu?.hasPushToken;

  const alerts = snapshot?.alerts ?? [];

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <h1 className="text-[20px] font-semibold tracking-tight text-foreground truncate">{site.name}</h1>
          <p className="text-[12px] text-muted-foreground truncate">
            {brand ? `${brand.name} · ` : ""}
            {site.primaryUrl}
            {site.repoBinding ? ` · ${site.repoBinding.rootPath.split(/[\\/]/).pop()}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button type="button" variant="secondary" size="sm" disabled={busyAudit} onClick={onRunAudit}>
            {busyAudit ? t("audit.running") : t("overview.runAudit")}
          </Button>
          <Button type="button" variant="primary" size="sm" disabled={busyRefresh} onClick={onRefreshAll}>
            {busyRefresh ? t("overview.refreshing") : t("overview.refreshAll")}
          </Button>
        </div>
      </header>

      <section className="space-y-2.5">
        <div className="grid grid-cols-3 gap-4">
          <MetricTile
            label={t("overview.healthScore")}
            value={healthValue ?? "—"}
            suffix={healthValue !== null ? "/ 100" : undefined}
            progress={healthValue}
            caption={snapshot ? t("overview.updatedAt", { time: formatRelativeTimestamp(snapshot.updatedAt) }) : t("audit.noRuns")}
          />
          <MetricTile
            label={t("overview.seoHealth")}
            value={latestAudit ? latestAudit.seoScore : "—"}
            suffix={latestAudit ? "/ 100" : undefined}
            progress={latestAudit ? latestAudit.seoScore : null}
            caption={latestAudit ? t("overview.failedChecks", { count: seoFailed }) : t("audit.noRuns")}
          />
          <MetricTile
            label={t("overview.geoReadiness")}
            value={latestAudit ? latestAudit.geoScore : "—"}
            suffix={latestAudit ? "/ 100" : undefined}
            progress={latestAudit ? latestAudit.geoScore : null}
            caption={
              latestAudit
                ? `20 Bots · llms.txt ${latestAudit.llmsTxt.exists ? t("audit.llmsFound") : t("audit.llmsMissing")}`
                : t("audit.noRuns")
            }
          />
        </div>
        <p className="px-1 text-[11px] text-muted-foreground">{t("overview.caveatBanner")}</p>
      </section>

      {hasUnconfiguredPlatforms ? (
        <SettingSection section={{ id: "guided-setup" }}>
          <SettingRow title={t("wizard.bannerTitle")} description={t("wizard.bannerDesc")} border={false}>
            <Button type="button" variant="field" size="sm" onClick={() => onStartGuidedSetup("all")}>
              {t("wizard.startAll")}
            </Button>
          </SettingRow>
        </SettingSection>
      ) : null}

      {alerts.length > 0 ? (
        <SettingSection section={{ id: "active-alerts", title: `${t("overview.alertsTitle")} (${alerts.length})` }}>
          {alerts.map((alert, idx) => (
            <SettingRow
              key={alert.id}
              title={alert.title}
              description={alert.detail}
              border={idx < alerts.length - 1}
            >
              <div className="flex items-center gap-2">
                <StatusDot label={alert.severity} tone={alert.severity === "critical" ? "danger" : "warn"} />
                <Button type="button" variant="field" size="xs" onClick={() => onInvestigateAlert(alert)}>
                  {t("overview.handoffInvestigate")}
                </Button>
                <Button type="button" variant="ghost" size="xs" onClick={() => onDismissAlert(alert.id)}>
                  {t("overview.dismiss")}
                </Button>
              </div>
            </SettingRow>
          ))}
        </SettingSection>
      ) : null}

      <SettingSection section={{ id: "platforms-telemetry", title: t("tabs.overview") }}>
        <SettingRow title={t("overview.googleCard")} description={google?.error ?? t("overview.googleEmpty")}>
          <div className="flex items-center gap-3">
            {google && !google.error ? (
              <span className="text-[12px] text-muted-foreground tabular-nums">
                {formatCompactNumber(google.totals.clicks)} {t("overview.clicks")} · {formatCompactNumber(google.totals.impressions)} {t("overview.impressions")} · #{google.totals.position || "—"}
              </span>
            ) : (
              <StatusDot label={google?.error ? t("overview.errorState") : t("overview.notConnected")} tone={google?.error ? "danger" : "neutral"} />
            )}
            <Button
              type="button"
              variant="field"
              size="xs"
              onClick={() => (google && !google.error ? onNavigateTab("searchPush") : onStartGuidedSetup("google"))}
            >
              {google && !google.error ? t("overview.details") : t("wizard.configureThis")}
            </Button>
          </div>
        </SettingRow>

        <SettingRow title={t("overview.cloudflareCard")} description={cf?.error ?? t("overview.cloudflareEmpty")}>
          <div className="flex items-center gap-3">
            {cf && !cf.error ? (
              <span className="text-[12px] text-muted-foreground tabular-nums">
                {formatCompactNumber(cf.searchBotRequests)} Search · {formatCompactNumber(cf.aiSearchBotRequests + cf.aiTrainingBotRequests + cf.aiAgentBotRequests)} AI · {formatPercent(cf.errorRate)} err
              </span>
            ) : (
              <StatusDot label={cf?.error ? t("overview.errorState") : t("overview.notConnected")} tone={cf?.error ? "danger" : "neutral"} />
            )}
            <Button
              type="button"
              variant="field"
              size="xs"
              onClick={() => (cf && !cf.error ? onNavigateTab("crawlerRadar") : onStartGuidedSetup("cloudflare"))}
            >
              {cf && !cf.error ? t("overview.details") : t("wizard.configureThis")}
            </Button>
          </div>
        </SettingRow>

        <SettingRow title={t("overview.bingCard")} description={bing?.error ?? t("overview.bingEmpty")}>
          <div className="flex items-center gap-3">
            {bing && !bing.error ? (
              <span className="text-[12px] text-muted-foreground tabular-nums">
                {formatCompactNumber(bing.totals.clicks)} {t("overview.clicks")}
                {bing.indexNow?.keyFileVerified ? ` · ${t("overview.indexNowVerified")}` : ""}
              </span>
            ) : (
              <StatusDot label={bing?.error ? t("overview.errorState") : t("overview.notConnected")} tone={bing?.error ? "warn" : "neutral"} />
            )}
            <Button
              type="button"
              variant="field"
              size="xs"
              onClick={() => (bing && !bing.error ? onNavigateTab("searchPush") : onStartGuidedSetup("bing"))}
            >
              {bing && !bing.error ? t("overview.details") : t("wizard.configureThis")}
            </Button>
          </div>
        </SettingRow>

        <SettingRow title={t("overview.baiduCard")} description={t("overview.baiduEmpty")}>
          <div className="flex items-center gap-3">
            {baidu?.pushConfigured || baidu?.consoleSnapshot ? (
              <span className="text-[12px] text-muted-foreground tabular-nums">
                {baidu.lastRemain !== undefined ? `${t("overview.remainQuota")} ${baidu.lastRemain}` : ""}
                {baidu.consoleSnapshot?.indexVolume !== undefined
                  ? `${baidu.lastRemain !== undefined ? " · " : ""}${t("overview.indexVolume")} ${formatCompactNumber(baidu.consoleSnapshot.indexVolume)}`
                  : ""}
              </span>
            ) : (
              <StatusDot label={t("overview.notConnected")} tone="neutral" />
            )}
            <Button
              type="button"
              variant="field"
              size="xs"
              onClick={() => (baidu?.pushConfigured ? onNavigateTab("searchPush") : onStartGuidedSetup("baidu"))}
            >
              {baidu?.pushConfigured ? t("overview.details") : t("wizard.configureThis")}
            </Button>
          </div>
        </SettingRow>

        <SettingRow title={t("overview.cwvCard")} description={perf?.error ?? t("overview.cwvEmpty")}>
          <div className="flex items-center gap-3">
            {perf?.lighthouse || perf?.crux ? (
              <span className="text-[12px] text-muted-foreground tabular-nums">
                Perf {perf.lighthouse?.performance ?? "—"} · LCP {formatMs(perf.crux?.lcpP75Ms ?? perf.lighthouse?.lcpMs)} · CLS{" "}
                {(perf.crux?.clsP75 ?? perf.lighthouse?.cls)?.toFixed(2) ?? "—"}
              </span>
            ) : (
              <StatusDot label={t("overview.idleState")} tone="neutral" />
            )}
          </div>
        </SettingRow>

        <SettingRow title={t("overview.geoCard")} description={t("overview.geoEmpty")} border={false}>
          <div className="flex items-center gap-3">
            {brandProbes.length > 0 ? (
              <span className="text-[12px] text-muted-foreground tabular-nums">
                {t("overview.mentionRate")} {formatPercent(mentionRate)} · {verifiedCitations} {t("overview.citationShare")}
              </span>
            ) : (
              <StatusDot label={t("overview.sampledBadge")} tone="neutral" />
            )}
            <Button
              type="button"
              variant="field"
              size="xs"
              onClick={() => (brandProbes.length > 0 ? onNavigateTab("geoLab") : onStartGuidedSetup("geo"))}
            >
              {brandProbes.length > 0 ? t("overview.details") : t("wizard.configureThis")}
            </Button>
          </div>
        </SettingRow>
      </SettingSection>
    </div>
  );
}
