import { useState } from "react";
import { useTranslation } from "@vetta-org/plugin-sdk";
import { SegmentedControl, SettingRow, SettingSection } from "@vetta-org/theme-ui/plugin-ui";
import { Button } from "@vetta-org/ui";
import { diffAuditRuns } from "../../../domain/audit-engine";
import type { AuditFinding, AuditRun, RepoSeoCheckReport, SiteProfile } from "../../../domain/observatory-types";
import { EmptyStatePanel } from "../../../shared/components/empty-state-panel";
import { MetricTile } from "../../../shared/components/metric-tile";
import { StatusDot } from "../../../shared/components/status-dot";
import { formatRelativeTimestamp } from "../../../shared/formatters/metric-formatters";
import { CrawlerMatrixGrid } from "./crawler-matrix-grid";
import { FindingCardItem } from "./finding-card-item";

export interface AuditWorkspaceProps {
  site: SiteProfile;
  runs: AuditRun[];
  repoReport?: RepoSeoCheckReport;
  busyAudit: boolean;
  busyRepo: boolean;
  onRunAudit: () => void;
  onCheckRepo: () => void;
  onFixFinding: (finding: AuditFinding) => void;
}

type FindingFilter = "issues" | "all" | "blocker" | "major" | "minor";

export function AuditWorkspace({
  site,
  runs,
  repoReport,
  busyAudit,
  busyRepo,
  onRunAudit,
  onCheckRepo,
  onFixFinding,
}: AuditWorkspaceProps) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<FindingFilter>("issues");

  const latest = runs[0];
  const previous = runs[1];
  const diff = latest && previous ? diffAuditRuns(previous, latest) : null;

  const filteredFindings = (latest?.findings ?? []).filter((f) => {
    if (filter === "issues") return f.status === "fail" || f.status === "warn";
    if (filter === "all") return true;
    return f.severity === filter;
  });

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <h1 className="text-[20px] font-semibold tracking-tight text-foreground">{t("tabs.audit")}</h1>
          <p className="text-[12px] text-muted-foreground">
            {latest
              ? t("audit.lastChecked", { time: formatRelativeTimestamp(latest.finishedAt), ms: latest.durationMs })
              : site.primaryUrl}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {site.repoBinding ? (
            <Button type="button" variant="secondary" size="sm" disabled={busyRepo} onClick={onCheckRepo}>
              {t("audit.checkRepo")}
            </Button>
          ) : null}
          <Button type="button" variant="primary" size="sm" disabled={busyAudit} onClick={onRunAudit}>
            {busyAudit ? t("audit.running") : t("audit.runQuick")}
          </Button>
        </div>
      </header>

      {!latest ? (
        <EmptyStatePanel
          iconClass="icon-[solar--shield-check-linear]"
          title={t("audit.noRuns")}
          description={t("audit.noRunsHint")}
          action={
            <Button type="button" variant="primary" size="sm" disabled={busyAudit} onClick={onRunAudit}>
              {busyAudit ? t("audit.running") : t("audit.runQuick")}
            </Button>
          }
        />
      ) : (
        <>
          <div className="grid grid-cols-3 gap-4">
            <MetricTile
              label={t("overview.seoHealth")}
              value={latest.seoScore}
              suffix="/ 100"
              progress={latest.seoScore}
              caption={t("audit.pageWords", { status: latest.page.statusCode, words: latest.page.wordCount })}
            />
            <MetricTile
              label={t("overview.geoReadiness")}
              value={latest.geoScore}
              suffix="/ 100"
              progress={latest.geoScore}
              caption={`H1 × ${latest.page.h1List.length} · JSON-LD ${latest.page.jsonLdTypes.length}`}
            />
            <MetricTile
              label={t("audit.llmsTxtTitle")}
              value={latest.llmsTxt.exists ? t("audit.llmsFound") : t("audit.llmsMissing")}
              caption={
                latest.llmsTxt.exists
                  ? t("audit.llmsMeta", { sections: latest.llmsTxt.sectionCount, links: latest.llmsTxt.linkCount })
                  : t("audit.llmsOptional")
              }
            />
          </div>

          {diff ? (
            <SettingSection section={{ id: "audit-diff", title: t("audit.diffSummary") }}>
              <SettingRow title={`SEO ${diff.seoScoreDelta >= 0 ? "+" : ""}${diff.seoScoreDelta} · GEO ${diff.geoScoreDelta >= 0 ? "+" : ""}${diff.geoScoreDelta}`} border={false}>
                <div className="flex items-center gap-4 text-[12px] text-muted-foreground tabular-nums">
                  <span>{t("audit.newIssues")}: {diff.newFindings.length}</span>
                  <span className="text-emerald-600 dark:text-emerald-400">{t("audit.fixedIssues")}: {diff.fixedFindings.length}</span>
                  <span>{t("audit.persistingIssues")}: {diff.persistingFindings.length}</span>
                </div>
              </SettingRow>
            </SettingSection>
          ) : null}

          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 px-1 py-1.5">
              <h2 className="text-[13px] font-medium text-foreground">
                {t("audit.findingsTitle")} ({filteredFindings.length})
              </h2>
              <SegmentedControl<FindingFilter>
                className="my-1"
                value={filter}
                onChange={setFilter}
                items={[
                  { key: "issues", label: t("audit.filterIssues") },
                  { key: "all", label: t("audit.filterAll") },
                  { key: "blocker", label: t("audit.filterBlocker") },
                  { key: "major", label: t("audit.filterMajor") },
                  { key: "minor", label: t("audit.filterMinor") },
                ]}
              />
            </div>

            <SettingSection section={{ id: "audit-findings" }}>
              {filteredFindings.length > 0 ? (
                filteredFindings.map((finding, idx) => (
                  <FindingCardItem
                    key={finding.id}
                    finding={finding}
                    isLast={idx === filteredFindings.length - 1}
                    onFixWithAgent={onFixFinding}
                  />
                ))
              ) : (
                <div className="px-4 py-6 text-center text-[12px] text-muted-foreground">
                  <StatusDot label={t("overview.noAlerts")} tone="success" />
                </div>
              )}
            </SettingSection>
          </div>

          <CrawlerMatrixGrid entries={latest.crawlerMatrix} />
        </>
      )}

      {repoReport ? (
        <SettingSection
          section={{ id: "repo-audit", title: t("audit.repoTitle") }}
          description={t("audit.repoFilesScanned", {
            count: repoReport.totalFilesScanned,
            time: formatRelativeTimestamp(repoReport.checkedAt),
          })}
        >
          <SettingRow title="robots.txt / sitemap / llms.txt" border={repoReport.issues.length > 0}>
            <div className="flex items-center gap-3">
              <StatusDot label="robots" tone={repoReport.hasRobotsFile ? "success" : "warn"} />
              <StatusDot label="sitemap" tone={repoReport.hasSitemapFile ? "success" : "warn"} />
              <StatusDot label="llms.txt" tone={repoReport.hasLlmsTxt ? "info" : "neutral"} />
            </div>
          </SettingRow>
          {repoReport.issues.map((issue, idx) => (
            <SettingRow
              key={idx}
              title={issue.title}
              description={issue.filePath ? `${issue.filePath} — ${issue.detail}` : issue.detail}
              border={idx < repoReport.issues.length - 1}
            >
              <StatusDot label={issue.severity} tone={issue.severity === "blocker" ? "danger" : "warn"} />
            </SettingRow>
          ))}
        </SettingSection>
      ) : null}
    </div>
  );
}
