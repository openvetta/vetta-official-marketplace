import { useState } from "react";
import { useTranslation } from "@vetta-org/plugin-sdk";
import { SegmentedControl, SettingRow, SettingSection } from "@vetta-org/theme-ui/plugin-ui";
import { Button } from "@vetta-org/ui";
import type { CloudflareObservatorySlice, SiteProfile } from "../../../domain/observatory-types";
import { EmptyStatePanel } from "../../../shared/components/empty-state-panel";
import { MetricTile } from "../../../shared/components/metric-tile";
import { StatusDot } from "../../../shared/components/status-dot";
import { formatBytes, formatCompactNumber, formatPercent, formatRelativeTimestamp } from "../../../shared/formatters/metric-formatters";
import { CrawlerBreakdownTable } from "./crawler-breakdown-table";

export interface CrawlerRadarWorkspaceProps {
  site: SiteProfile;
  slice?: CloudflareObservatorySlice;
  busy: boolean;
  onRefresh: (windowHours: number) => void;
  onOpenConnections: () => void;
  onStartGuidedSetup: () => void;
  onOpenExternal: (url: string) => void;
}

type WindowKey = "24" | "168" | "720";

export function CrawlerRadarWorkspace({
  site,
  slice,
  busy,
  onRefresh,
  onOpenConnections,
  onStartGuidedSetup,
  onOpenExternal,
}: CrawlerRadarWorkspaceProps) {
  const { t } = useTranslation();
  const [windowKey, setWindowKey] = useState<WindowKey>("168");

  const cf = site.connections.cloudflare;
  const aiControlUrl =
    cf?.accountId && cf?.zoneId
      ? `https://dash.cloudflare.com/${cf.accountId}/${cf.zoneId}/ai`
      : "https://dash.cloudflare.com/?to=/:account/:zone/ai";

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[20px] font-semibold tracking-tight text-foreground">{t("tabs.crawlerRadar")}</h1>
          <p className="text-[12px] text-muted-foreground">
            {slice
              ? `Zone ${slice.zoneId} · ${t("overview.updatedAt", { time: formatRelativeTimestamp(slice.fetchedAt) })}`
              : t("radar.subtitle")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 py-1">
          <SegmentedControl<WindowKey>
            className="my-1"
            value={windowKey}
            onChange={(next) => {
              setWindowKey(next);
              if (cf?.zoneId) onRefresh(Number(next));
            }}
            items={[
              { key: "24", label: t("radar.window24h") },
              { key: "168", label: t("radar.window7d") },
              { key: "720", label: t("radar.window30d") },
            ]}
          />
          <Button type="button" variant="secondary" size="sm" onClick={() => onOpenExternal(aiControlUrl)}>
            {t("radar.openAiCrawlControl")}
          </Button>
          <Button type="button" variant="primary" size="sm" disabled={busy || !cf?.zoneId} onClick={() => onRefresh(Number(windowKey))}>
            {busy ? t("radar.querying") : t("radar.refresh")}
          </Button>
        </div>
      </header>

      {!cf?.zoneId ? (
        <EmptyStatePanel
          iconClass="icon-[solar--radar-2-linear]"
          title={t("radar.notConnectedTitle")}
          description={t("radar.notConnected")}
          action={
            <>
              <Button type="button" variant="primary" size="sm" onClick={onStartGuidedSetup}>
                {t("wizard.configureThis")}
              </Button>
              <Button type="button" variant="secondary" size="sm" onClick={onOpenConnections}>
                {t("overview.connectNow")}
              </Button>
            </>
          }
        />
      ) : slice?.error ? (
        <div className="rounded-2xl bg-card p-5 text-[12px] text-destructive">Cloudflare GraphQL: {slice.error}</div>
      ) : slice ? (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <MetricTile label={t("radar.searchGroup")} value={formatCompactNumber(slice.searchBotRequests)} />
            <MetricTile label={t("radar.aiSearchGroup")} value={formatCompactNumber(slice.aiSearchBotRequests)} />
            <MetricTile label={t("radar.aiTrainingGroup")} value={formatCompactNumber(slice.aiTrainingBotRequests)} />
            <MetricTile
              label={t("overview.errorRate")}
              value={formatPercent(slice.errorRate)}
              caption={`${t("radar.aiAgentGroup")}: ${formatCompactNumber(slice.aiAgentBotRequests)}`}
            />
          </div>

          <SettingSection section={{ id: "cf-breakdown", title: t("radar.breakdownTitle") }}>
            <CrawlerBreakdownTable crawlers={slice.crawlers} />
          </SettingSection>

          <SettingSection section={{ id: "cf-paths", title: t("radar.topPaths") }}>
            {slice.topPaths.length > 0 ? (
              slice.topPaths.slice(0, 10).map((row, idx) => (
                <SettingRow
                  key={`${row.crawler}-${row.path}-${idx}`}
                  title={row.path}
                  description={`${row.crawler} · ${formatBytes(row.bytes)}`}
                  border={idx < Math.min(slice.topPaths.length, 10) - 1}
                >
                  <div className="flex items-center gap-3 tabular-nums text-[12px]">
                    <span className="font-medium text-foreground">{formatCompactNumber(row.requests)}</span>
                    {row.status4xx5xx > 0 ? <StatusDot label={`${row.status4xx5xx} err`} tone="danger" /> : null}
                  </div>
                </SettingRow>
              ))
            ) : (
              <div className="p-4 text-[12px] text-muted-foreground">{t("radar.noTraffic")}</div>
            )}
          </SettingSection>

          <SettingSection section={{ id: "cf-robots", title: t("radar.robotsAudit") }}>
            <SettingRow
              title="robots.txt"
              description={slice.managedRobots ? `Sitemaps: ${slice.managedRobots.sitemaps.join(", ") || "—"}` : "/ai-audit/robots"}
              border={false}
            >
              {slice.managedRobots ? (
                <StatusDot
                  label={`HTTP ${slice.managedRobots.status ?? 200} · ${slice.managedRobots.userAgentCount} UA`}
                  tone="success"
                />
              ) : (
                <StatusDot label="—" tone="neutral" />
              )}
            </SettingRow>
          </SettingSection>
        </>
      ) : (
        <EmptyStatePanel
          iconClass="icon-[solar--radar-2-linear]"
          title={t("radar.readyTitle")}
          description={t("radar.readyDesc")}
        />
      )}
    </div>
  );
}
