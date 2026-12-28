import { useState } from "react";
import { useTranslation } from "@vetta-org/plugin-sdk";
import { SettingSection } from "@vetta-org/theme-ui/plugin-ui";
import { Button, INPUT_FILL_CLASS, Input, cn } from "@vetta-org/ui";
import type {
  BaiduConsoleSnapshot,
  PushChannel,
  PushRecord,
  SiteObservatorySnapshot,
  SiteProfile,
} from "../../../domain/observatory-types";
import { formatCompactNumber, formatPercent } from "../../../shared/formatters/metric-formatters";
import { BaiduConsolePanel } from "./baidu-console-panel";
import { UrlPushPanel } from "./url-push-panel";

export interface SearchPushWorkspaceProps {
  site: SiteProfile;
  snapshot?: SiteObservatorySnapshot;
  pushLedger: PushRecord[];
  busyPush: boolean;
  busyInspect: boolean;
  inspectOutput: Record<string, unknown> | null;
  onInspectUrl: (url: string) => void;
  onPushUrls: (urls: string[], channels: PushChannel[]) => void;
  onSaveBaiduSnapshot: (snap: BaiduConsoleSnapshot) => void;
  onOpenExternal: (url: string) => void;
}

export function SearchPushWorkspace({
  site,
  snapshot,
  pushLedger,
  busyPush,
  busyInspect,
  inspectOutput,
  onInspectUrl,
  onPushUrls,
  onSaveBaiduSnapshot,
  onOpenExternal,
}: SearchPushWorkspaceProps) {
  const { t } = useTranslation();
  const [inspectUrl, setInspectUrl] = useState(site.primaryUrl);
  const siteLedger = pushLedger.filter((p) => p.siteId === site.id);

  return (
    <div className="space-y-4">
      <header className="mb-6 space-y-1">
        <h1 className="text-[20px] font-semibold tracking-tight text-foreground">{t("tabs.searchPush")}</h1>
        <p className="text-[12px] text-muted-foreground">{t("searchPush.subtitle")}</p>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <SettingSection section={{ id: "gsc-queries", title: t("searchPush.googleQueries") }}>
          <div className="p-4">
            {snapshot?.google?.topQueries.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-[12px]">
                  <thead>
                    <tr className="text-left text-[11px] text-muted-foreground">
                      <th className="pb-2 pr-2 font-medium">{t("searchPush.colQuery")}</th>
                      <th className="pb-2 px-2 font-medium text-right">{t("searchPush.colClicks")}</th>
                      <th className="pb-2 px-2 font-medium text-right">{t("searchPush.colImpr")}</th>
                      <th className="pb-2 px-2 font-medium text-right">{t("searchPush.colCtr")}</th>
                      <th className="pb-2 pl-2 font-medium text-right">{t("searchPush.colPos")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40">
                    {snapshot.google.topQueries.slice(0, 10).map((row, idx) => (
                      <tr key={idx}>
                        <td className="py-2 pr-2 truncate max-w-[180px] text-foreground">{row.keys[0]}</td>
                        <td className="py-2 px-2 text-right tabular-nums">{formatCompactNumber(row.clicks)}</td>
                        <td className="py-2 px-2 text-right tabular-nums text-muted-foreground">{formatCompactNumber(row.impressions)}</td>
                        <td className="py-2 px-2 text-right tabular-nums text-muted-foreground">{formatPercent(row.ctr)}</td>
                        <td className="py-2 pl-2 text-right tabular-nums text-muted-foreground">{row.position.toFixed(1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-[12px] text-muted-foreground leading-relaxed">
                {snapshot?.google?.error ?? t("overview.googleEmpty")}
              </p>
            )}
          </div>
        </SettingSection>

        <SettingSection section={{ id: "bing-queries", title: t("searchPush.bingQueries") }}>
          <div className="p-4">
            {snapshot?.bing?.topQueries.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-[12px]">
                  <thead>
                    <tr className="text-left text-[11px] text-muted-foreground">
                      <th className="pb-2 pr-2 font-medium">{t("searchPush.colQuery")}</th>
                      <th className="pb-2 px-2 font-medium text-right">{t("searchPush.colClicks")}</th>
                      <th className="pb-2 px-2 font-medium text-right">{t("searchPush.colImpr")}</th>
                      <th className="pb-2 pl-2 font-medium text-right">{t("searchPush.colPos")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40">
                    {snapshot.bing.topQueries.slice(0, 10).map((row, idx) => (
                      <tr key={idx}>
                        <td className="py-2 pr-2 truncate max-w-[200px] text-foreground">{row.query}</td>
                        <td className="py-2 px-2 text-right tabular-nums">{formatCompactNumber(row.clicks)}</td>
                        <td className="py-2 px-2 text-right tabular-nums text-muted-foreground">{formatCompactNumber(row.impressions)}</td>
                        <td className="py-2 pl-2 text-right tabular-nums text-muted-foreground">{row.avgPosition?.toFixed(1) ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-[12px] text-muted-foreground leading-relaxed">
                {snapshot?.bing?.error ?? t("overview.bingEmpty")}
              </p>
            )}
          </div>
        </SettingSection>
      </div>

      <SettingSection section={{ id: "url-inspect", title: t("searchPush.inspectTitle") }}>
        <div className="p-4 space-y-3">
          <div className="flex flex-wrap gap-2">
            <Input
              type="url"
              value={inspectUrl}
              onChange={(e) => setInspectUrl(e.target.value)}
              placeholder={t("searchPush.inspectPlaceholder")}
              className={cn(INPUT_FILL_CLASS, "flex-1 min-w-[220px] font-mono text-[12px]")}
            />
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={busyInspect || !inspectUrl.trim()}
              onClick={() => onInspectUrl(inspectUrl.trim())}
            >
              {busyInspect ? t("searchPush.inspecting") : t("searchPush.inspectAction")}
            </Button>
          </div>
          {inspectOutput ? (
            <pre className="rounded-xl bg-muted/50 p-3.5 text-[11px] font-mono overflow-x-auto max-h-60 text-foreground/90">
              {JSON.stringify(inspectOutput, null, 2)}
            </pre>
          ) : null}
        </div>
      </SettingSection>

      <UrlPushPanel site={site} ledger={siteLedger} busyPush={busyPush} onPush={onPushUrls} />

      <BaiduConsolePanel
        site={site}
        snapshot={snapshot?.baidu?.consoleSnapshot}
        onOpenExternal={onOpenExternal}
        onSaveSnapshot={onSaveBaiduSnapshot}
      />
    </div>
  );
}
