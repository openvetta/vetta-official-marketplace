import { useState } from "react";
import { useTranslation } from "@vetta-org/plugin-sdk";
import { SettingSection } from "@vetta-org/theme-ui/plugin-ui";
import { Button, INPUT_FILL_CLASS, Input } from "@vetta-org/ui";
import type { BaiduConsoleSnapshot, SiteProfile } from "../../../domain/observatory-types";
import { buildConsoleDeepLinks } from "../../../services/baidu-provider";
import { formatRelativeTimestamp } from "../../../shared/formatters/metric-formatters";

export interface BaiduConsolePanelProps {
  site: SiteProfile;
  snapshot?: BaiduConsoleSnapshot;
  onOpenExternal: (url: string) => void;
  onSaveSnapshot: (snapshot: BaiduConsoleSnapshot) => void;
}

export function BaiduConsolePanel({ site, snapshot, onOpenExternal, onSaveSnapshot }: BaiduConsolePanelProps) {
  const { t, locale } = useTranslation();
  const isZh = locale.startsWith("zh");

  const [indexVolume, setIndexVolume] = useState(snapshot?.indexVolume !== undefined ? String(snapshot.indexVolume) : "");
  const [clicks7d, setClicks7d] = useState(snapshot?.clicks7d !== undefined ? String(snapshot.clicks7d) : "");
  const [impressions7d, setImpressions7d] = useState(snapshot?.impressions7d !== undefined ? String(snapshot.impressions7d) : "");
  const [aiCitations7d, setAiCitations7d] = useState(snapshot?.aiCitations7d !== undefined ? String(snapshot.aiCitations7d) : "");
  const [notes, setNotes] = useState(snapshot?.notes ?? "");

  const baiduLinks = buildConsoleDeepLinks(site.domain, site.primaryUrl).filter(
    (link) => link.platform === "baidu" || link.id === "baidu-index-trends" || link.id === "google-trends",
  );

  const handleSave = () => {
    const parseNum = (raw: string) => {
      const trimmed = raw.trim();
      if (!trimmed) return undefined;
      const n = Number(trimmed);
      return Number.isFinite(n) ? n : undefined;
    };
    onSaveSnapshot({
      capturedAt: new Date().toISOString(),
      source: "manual",
      indexVolume: parseNum(indexVolume),
      clicks7d: parseNum(clicks7d),
      impressions7d: parseNum(impressions7d),
      aiCitations7d: parseNum(aiCitations7d),
      notes: notes.trim() || undefined,
    });
  };

  return (
    <SettingSection
      section={{ id: "baidu-console" }}
      title={
        <div className="flex items-center justify-between gap-2">
          <span>{t("searchPush.baiduConsoleTitle")}</span>
          {snapshot ? (
            <span className="text-[11px] font-normal text-muted-foreground">
              {t("searchPush.snapshotAt", { time: formatRelativeTimestamp(snapshot.capturedAt), source: snapshot.source })}
            </span>
          ) : null}
        </div>
      }
      description={t("searchPush.baiduNotice")}
    >
      <div className="p-4 space-y-4">
        <div className="flex flex-wrap gap-1.5">
          {baiduLinks.map((link) => (
            <Button key={link.id} type="button" variant="field" size="xs" onClick={() => onOpenExternal(link.url)}>
              <span>{isZh ? link.zhLabel : link.label}</span>
              <span className="icon-[solar--arrow-right-up-linear] size-3 text-muted-foreground" />
            </Button>
          ))}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <label className="space-y-1">
            <span className="text-[11px] text-muted-foreground">{t("overview.indexVolume")}</span>
            <Input type="number" value={indexVolume} onChange={(e) => setIndexVolume(e.target.value)} placeholder="1240" className={INPUT_FILL_CLASS} />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-muted-foreground">{t("overview.clicks7dSnap")}</span>
            <Input type="number" value={clicks7d} onChange={(e) => setClicks7d(e.target.value)} placeholder="380" className={INPUT_FILL_CLASS} />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-muted-foreground">{t("overview.impressions")}</span>
            <Input type="number" value={impressions7d} onChange={(e) => setImpressions7d(e.target.value)} placeholder="9200" className={INPUT_FILL_CLASS} />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-muted-foreground">{t("overview.aiCitationsSnap")}</span>
            <Input type="number" value={aiCitations7d} onChange={(e) => setAiCitations7d(e.target.value)} placeholder="42" className={INPUT_FILL_CLASS} />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={t("searchPush.notesPlaceholder")}
            className={`${INPUT_FILL_CLASS} flex-1 min-w-[200px]`}
          />
          <Button type="button" variant="primary" size="sm" onClick={handleSave}>
            {t("searchPush.saveSnapshot")}
          </Button>
        </div>
      </div>
    </SettingSection>
  );
}
