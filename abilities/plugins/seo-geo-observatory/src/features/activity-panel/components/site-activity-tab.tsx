import { useState } from "react";
import { useActivityTab, useTranslation, type PluginContext } from "@vetta-org/plugin-sdk";
import { SettingRow, SettingSection } from "@vetta-org/theme-ui/plugin-ui";
import { Button } from "@vetta-org/ui";
import type { ObservatoryStore } from "../../../domain/observatory-store";
import { auditLocalRepoSeo } from "../../../services/repo-audit-service";
import { runLiveSiteAudit } from "../../../services/safe-http-client";
import { MetricTile } from "../../../shared/components/metric-tile";
import { StatusDot } from "../../../shared/components/status-dot";
import { useObservatoryStore } from "../../workbench/hooks/use-observatory-store";

export interface SiteActivityTabProps {
  ctx: PluginContext;
  store: ObservatoryStore;
  workbenchViewId: string;
}

export function SiteActivityTab({ ctx, store, workbenchViewId }: SiteActivityTabProps) {
  const { t } = useTranslation();
  const { cwd } = useActivityTab();
  const { state } = useObservatoryStore(store);
  const [busy, setBusy] = useState(false);

  const boundSite = store.findSiteForCwd(cwd);
  const latestAudit = boundSite ? state.auditRuns[boundSite.id]?.[0] : undefined;
  const snapshot = boundSite ? state.snapshots[boundSite.id] : undefined;
  const repoReport = boundSite ? state.repoReports[boundSite.id] : undefined;

  const handleQuickAudit = async () => {
    if (!boundSite) return;
    setBusy(true);
    try {
      const run = await runLiveSiteAudit(ctx, boundSite.id, boundSite.primaryUrl);
      await store.recordAuditRun(run);
      ctx.ui.notify({
        message: `SEO ${run.seoScore} / GEO ${run.geoScore}`,
        variant: "success",
        openView: { viewId: workbenchViewId, params: { site: boundSite.id, tab: "audit" } },
      });
    } catch (error) {
      ctx.ui.notify({ message: t("errors.auditFailed"), error });
    } finally {
      setBusy(false);
    }
  };

  const handleCheckRepo = async () => {
    const targetPath = boundSite?.repoBinding?.rootPath ?? cwd;
    if (!targetPath) return;
    setBusy(true);
    try {
      const report = await auditLocalRepoSeo(ctx, targetPath);
      if (boundSite) {
        await store.saveRepoReport(boundSite.id, report);
      }
      ctx.ui.notify({ message: `${report.issues.length} issue(s)`, variant: "info" });
    } catch (error) {
      ctx.ui.notify({ message: t("errors.auditFailed"), error });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto p-4 space-y-5 bg-background text-foreground">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold truncate">{boundSite ? boundSite.name : t("nav.activityTab")}</div>
          <div className="text-[11px] text-muted-foreground font-mono truncate">{boundSite?.domain ?? cwd ?? "—"}</div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() =>
            void ctx.ui.openWorkspaceView(
              workbenchViewId,
              boundSite ? { params: { site: boundSite.id, tab: "overview" } } : undefined,
            )
          }
        >
          {t("activity.openWorkbench")}
        </Button>
      </div>

      {!boundSite ? (
        <SettingSection section={{ id: "activity-bind", title: t("activity.bindCurrent") }} description={t("activity.noMatch")}>
          {cwd && state.sites.length > 0 ? (
            state.sites.map((site, idx) => (
              <SettingRow key={site.id} title={site.name} description={site.domain} border={idx < state.sites.length - 1}>
                <Button type="button" variant="field" size="xs" onClick={() => void store.bindRepoPath(site.id, cwd)}>
                  {t("dialog.confirm")}
                </Button>
              </SettingRow>
            ))
          ) : (
            <div className="p-4 text-[12px] text-muted-foreground">{t("activity.noMatch")}</div>
          )}
        </SettingSection>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            <MetricTile label="SEO" value={latestAudit?.seoScore ?? "—"} progress={latestAudit?.seoScore ?? null} />
            <MetricTile label="GEO" value={latestAudit?.geoScore ?? "—"} progress={latestAudit?.geoScore ?? null} />
          </div>

          <div className="flex gap-2">
            <Button type="button" variant="primary" size="sm" className="flex-1" disabled={busy} onClick={() => void handleQuickAudit()}>
              {t("activity.quickAudit")}
            </Button>
            <Button type="button" variant="secondary" size="sm" className="flex-1" disabled={busy} onClick={() => void handleCheckRepo()}>
              {t("activity.checkRepo")}
            </Button>
          </div>

          {snapshot?.alerts.length ? (
            <SettingSection section={{ id: "activity-alerts", title: `${t("overview.alertsTitle")} (${snapshot.alerts.length})` }}>
              {snapshot.alerts.slice(0, 4).map((a, idx) => (
                <SettingRow
                  key={a.id}
                  title={a.title}
                  description={a.detail}
                  border={idx < Math.min(snapshot.alerts.length, 4) - 1}
                >
                  <StatusDot label={a.severity} tone={a.severity === "critical" ? "danger" : "warn"} />
                </SettingRow>
              ))}
            </SettingSection>
          ) : null}

          {repoReport ? (
            <SettingSection section={{ id: "activity-repo", title: t("audit.repoTitle") }}>
              <SettingRow title="robots / sitemap / llms.txt" border={false}>
                <div className="flex items-center gap-2.5">
                  <StatusDot label="robots" tone={repoReport.hasRobotsFile ? "success" : "warn"} />
                  <StatusDot label="sitemap" tone={repoReport.hasSitemapFile ? "success" : "warn"} />
                  <StatusDot label="llms" tone={repoReport.hasLlmsTxt ? "info" : "neutral"} />
                </div>
              </SettingRow>
            </SettingSection>
          ) : null}
        </>
      )}
    </div>
  );
}
