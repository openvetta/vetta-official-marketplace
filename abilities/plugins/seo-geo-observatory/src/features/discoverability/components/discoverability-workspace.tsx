import { useState } from "react";
import { useTranslation, type PluginContext } from "@vetta-org/plugin-sdk";
import { SettingRow, SettingSection } from "@vetta-org/theme-ui/plugin-ui";
import { Button, INPUT_FILL_CLASS, Input, cn } from "@vetta-org/ui";
import { auditEntityDiscoverability } from "../../../domain/discoverability-engine";
import type { DiscoverableEntity, EntityDiscoverabilityAudit } from "../../../domain/discoverability-types";
import type { ObservatoryStore } from "../../../domain/observatory-store";
import type { KnownWorkspaceProject, SiteProfile } from "../../../domain/observatory-types";
import {
  runDiscoverabilityScan,
  type DiscoverabilityScanResult,
  type DiscoverabilityScanRow,
} from "../../../services/entity-discovery-service";
import { EmptyStatePanel } from "../../../shared/components/empty-state-panel";
import { MetricTile } from "../../../shared/components/metric-tile";
import { StatusDot } from "../../../shared/components/status-dot";

export interface DiscoverabilityWorkspaceProps {
  ctx: PluginContext;
  store: ObservatoryStore;
  activeSite: SiteProfile | null;
  knownProjects: KnownWorkspaceProject[];
}

export function DiscoverabilityWorkspace({
  ctx,
  store,
  activeSite,
  knownProjects,
}: DiscoverabilityWorkspaceProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [rootPath, setRootPath] = useState(
    activeSite?.repoBinding?.rootPath ?? knownProjects[0]?.path ?? "",
  );
  const [busy, setBusy] = useState(false);
  const [scan, setScan] = useState<DiscoverabilityScanResult | null>(null);
  const [selected, setSelected] = useState<EntityDiscoverabilityAudit | null>(null);

  const handleScan = async () => {
    setBusy(true);
    try {
      const result = await runDiscoverabilityScan(ctx, store, {
        query: query.trim() || undefined,
        rootPath: rootPath.trim() || undefined,
      });
      setScan(result);
      setSelected(null);
    } catch (error) {
      ctx.ui.notify({ message: t("errors.refreshFailed"), error });
    } finally {
      setBusy(false);
    }
  };

  const handleAuditRow = (row: DiscoverabilityScanRow) => {
    const keywords = scan && scan.keywords.length > 0 ? scan.keywords : undefined;
    setSelected(auditEntityDiscoverability(row.audit.entity as DiscoverableEntity, { keywords }));
  };

  const gapRows = scan
    ? scan.rows.filter((row) => row.missingKeywords.length > 0 || row.docsOnlyKeywords.length > 0)
    : [];

  const describeGap = (row: DiscoverabilityScanRow): string => {
    const parts: string[] = [];
    if (row.missingKeywords.length > 0) {
      parts.push(`${t("disc.missing")}: ${row.missingKeywords.join(", ")}`);
    }
    if (row.docsOnlyKeywords.length > 0) {
      parts.push(`${t("disc.docsOnly")}: ${row.docsOnlyKeywords.join(", ")}`);
    }
    const addTo = Array.from(new Set(row.audit.placementPlan.flatMap((p) => p.addTo)));
    if (addTo.length > 0) {
      parts.push(`${t("disc.placement")}: ${addTo.join(", ")}`);
    }
    return parts.join(" · ");
  };

  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <h1 className="text-[20px] font-semibold tracking-tight text-foreground">{t("disc.title")}</h1>
        <p className="max-w-2xl text-[12px] leading-relaxed text-muted-foreground">{t("disc.subtitle")}</p>
      </header>

      <SettingSection section={{ id: "disc-scan-controls" }}>
        <SettingRow title={t("disc.queryLabel")}>
          <div className="flex items-center gap-2">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !busy) void handleScan();
              }}
              placeholder={t("disc.queryPlaceholder")}
              className={cn(INPUT_FILL_CLASS, "w-44 text-[12px]")}
            />
            <Button type="button" variant="primary" size="sm" disabled={busy} onClick={() => void handleScan()}>
              {busy ? t("disc.scanning") : t("disc.scan")}
            </Button>
          </div>
        </SettingRow>
        <SettingRow title={t("disc.rootLabel")} description={t("disc.rootHint")} border={false}>
          <Input
            value={rootPath}
            onChange={(e) => setRootPath(e.target.value)}
            placeholder={t("disc.rootPlaceholder")}
            className={cn(INPUT_FILL_CLASS, "w-64 font-mono text-[12px]")}
          />
        </SettingRow>
      </SettingSection>

      {!scan ? (
        <EmptyStatePanel
          iconClass="icon-[solar--magnifier-bold-duotone]"
          title={t("disc.emptyTitle")}
          description={t("disc.emptyDesc")}
        />
      ) : (
        <>
          <div className="grid grid-cols-3 gap-4">
            <MetricTile
              label={t("disc.scanned")}
              value={scan.scannedCount}
              caption={
                scan.marketplaceScanned
                  ? t("disc.marketplaceScanned")
                  : scan.rootPath ?? t("disc.rootUnset")
              }
            />
            <MetricTile
              label={t("disc.findable")}
              value={scan.findableCount}
              progress={scan.scannedCount > 0 ? Math.round((scan.findableCount / scan.scannedCount) * 100) : null}
            />
            <MetricTile label={t("disc.missing")} value={scan.missingCount} tone="warn" />
          </div>

          <SettingSection
            section={{ id: "disc-host-catalog", title: t("disc.catalogTitle", { count: scan.catalog?.total ?? 0 }) }}
            description={t("disc.catalogHint")}
          >
            {!scan.catalog ? (
              <div className="px-4 pb-4 text-[12px] text-muted-foreground">{t("disc.catalogUnavailable")}</div>
            ) : scan.catalog.items.length === 0 ? (
              <div className="px-4 pb-4 text-[12px] text-muted-foreground">{t("disc.catalogEmpty")}</div>
            ) : (
              scan.catalog.items.slice(0, 20).map((item, idx) => (
                <SettingRow
                  key={item.id}
                  title={item.name}
                  description={[
                    item.type,
                    item.source.name ?? item.source.kind,
                    item.version,
                    item.installed ? t("disc.installed") : t("disc.notInstalled"),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  border={idx < Math.min(scan.catalog!.items.length, 20) - 1}
                >
                  <span className="text-[11px] text-muted-foreground">
                    {item.matchedFields.length > 0
                      ? t("disc.matchedFields", { fields: item.matchedFields.join(", ") })
                      : t("disc.fullCatalog")}
                  </span>
                </SettingRow>
              ))
            )}
          </SettingSection>

          <SettingSection
            section={{ id: "disc-results", title: `${t("disc.resultsTitle")} (${scan.rows.length})` }}
          >
            {scan.rows.length === 0 ? (
              <div className="px-4 pb-4 text-[12px] text-muted-foreground">{t("disc.emptyResultsHint")}</div>
            ) : (
              scan.rows.slice(0, 25).map((row, idx) => (
                <SettingRow
                  key={row.entityId}
                  title={row.name}
                  description={`${row.kind} · ${row.sourcePath ?? row.source} · ${t("disc.scoreTotal")} ${row.audit.scores.total}${
                    row.catalogHit && row.catalogHit.matchedFields.length > 0
                      ? ` · ${t("disc.matchedFields", { fields: row.catalogHit.matchedFields.join(", ") })}`
                      : ""
                  }`}
                  border={idx < Math.min(scan.rows.length, 25) - 1}
                >
                  <div className="flex items-center gap-3">
                    <StatusDot
                      label={
                        row.matched
                          ? t("disc.match")
                          : row.docsOnlyKeywords.length > 0
                            ? t("disc.docsOnly")
                            : t("disc.noMatch")
                      }
                      tone={row.matched ? "success" : row.docsOnlyKeywords.length > 0 ? "warn" : "danger"}
                    />
                    <Button type="button" variant="field" size="xs" onClick={() => handleAuditRow(row)}>
                      {t("disc.viewDetail")}
                    </Button>
                  </div>
                </SettingRow>
              ))
            )}
          </SettingSection>

          {gapRows.length > 0 ? (
            <SettingSection section={{ id: "disc-gaps", title: t("disc.gapsTitle") }}>
              {gapRows.slice(0, 15).map((row, idx) => (
                <SettingRow
                  key={row.entityId}
                  title={row.name}
                  description={describeGap(row)}
                  border={idx < Math.min(gapRows.length, 15) - 1}
                >
                  <span className="text-[11px] text-muted-foreground">{row.kind}</span>
                </SettingRow>
              ))}
            </SettingSection>
          ) : null}

          {selected ? (
            <SettingSection section={{ id: "disc-audit", title: `${t("disc.auditTitle")} · ${selected.entity.name}` }}>
              <SettingRow title={t("disc.scoreTotal")}>
                <span className="text-[12px] font-medium tabular-nums">{selected.scores.total} / 100</span>
              </SettingRow>
              <SettingRow title={t("disc.scoreCoverage")}>
                <span className="text-[12px] tabular-nums">{selected.scores.coverageScore}</span>
              </SettingRow>
              <SettingRow title={t("disc.scoreMetadata")}>
                <span className="text-[12px] tabular-nums">{selected.scores.metadataScore}</span>
              </SettingRow>
              <SettingRow title={t("disc.scoreSurfaces")}>
                <span className="text-[12px] tabular-nums">{selected.scores.surfacesScore}</span>
              </SettingRow>
              <SettingRow title={t("disc.scoreNaming")} border={selected.findings.length > 0}>
                <span className="text-[12px] tabular-nums">{selected.scores.namingScore}</span>
              </SettingRow>
              {selected.findings.slice(0, 12).map((finding, idx) => (
                <SettingRow
                  key={`${finding.code}-${idx}`}
                  title={finding.title}
                  description={`${finding.detail} ${t("disc.fixPrefix")}${finding.fix}`}
                  border={idx < Math.min(selected.findings.length, 12) - 1}
                >
                  <StatusDot
                    label={finding.status}
                    tone={finding.status === "fail" ? "danger" : "warn"}
                  />
                </SettingRow>
              ))}
            </SettingSection>
          ) : null}
        </>
      )}
    </div>
  );
}
