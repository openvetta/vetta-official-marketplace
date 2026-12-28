import { useState } from "react";
import { useTranslation } from "@vetta-org/plugin-sdk";
import { SettingRow, SettingSection } from "@vetta-org/theme-ui/plugin-ui";
import { Button, TEXTAREA_FILL_CLASS, cn } from "@vetta-org/ui";
import type { PushChannel, PushRecord, SiteProfile } from "../../../domain/observatory-types";
import { StatusDot } from "../../../shared/components/status-dot";
import { formatRelativeTimestamp } from "../../../shared/formatters/metric-formatters";

export interface UrlPushPanelProps {
  site: SiteProfile;
  ledger: PushRecord[];
  busyPush: boolean;
  onPush: (urls: string[], channels: PushChannel[]) => void;
}

const CHANNEL_OPTIONS: Array<{ id: PushChannel; label: string }> = [
  { id: "indexnow", label: "IndexNow" },
  { id: "bing-submit", label: "Bing Batch" },
  { id: "baidu-urls", label: "Baidu Push" },
  { id: "gsc-sitemap", label: "Google Sitemap" },
];

export function UrlPushPanel({ site, ledger, busyPush, onPush }: UrlPushPanelProps) {
  const { t } = useTranslation();
  const [urlText, setUrlText] = useState(site.primaryUrl);
  const [selected, setSelected] = useState<PushChannel[]>(["indexnow", "baidu-urls"]);

  const toggleChannel = (ch: PushChannel) => {
    setSelected((prev) => (prev.includes(ch) ? prev.filter((item) => item !== ch) : [...prev, ch]));
  };

  const handleSubmit = () => {
    const urls = urlText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (urls.length === 0 || selected.length === 0) return;
    onPush(urls, selected);
  };

  return (
    <SettingSection
      section={{ id: "url-push-center", title: t("searchPush.pushTitle") }}
      description={t("searchPush.indexingBoundary")}
    >
      <div className="p-4 space-y-3.5">
        <textarea
          rows={3}
          value={urlText}
          onChange={(e) => setUrlText(e.target.value)}
          placeholder={t("searchPush.pushPlaceholder")}
          className={cn(TEXTAREA_FILL_CLASS, "w-full rounded-xl px-3.5 py-2.5 text-[12px] font-mono")}
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {CHANNEL_OPTIONS.map((ch) => {
              const active = selected.includes(ch.id);
              return (
                <Button
                  key={ch.id}
                  type="button"
                  size="xs"
                  variant={active ? "secondary" : "ghost"}
                  className="rounded-full"
                  onClick={() => toggleChannel(ch.id)}
                >
                  {ch.label}
                </Button>
              );
            })}
          </div>
          <Button type="button" variant="primary" size="sm" disabled={busyPush || selected.length === 0} onClick={handleSubmit}>
            {busyPush ? t("searchPush.pushing") : t("searchPush.pushAction")}
          </Button>
        </div>
      </div>

      {ledger.length > 0 ? (
        <div className="border-t border-border/50">
          {ledger.slice(0, 8).map((rec, idx) => (
            <SettingRow
              key={rec.id}
              title={rec.channel}
              description={rec.message}
              border={idx < Math.min(ledger.length, 8) - 1}
            >
              <div className="flex items-center gap-3">
                <StatusDot
                  label={rec.status}
                  tone={rec.status === "ok" ? "success" : rec.status === "partial" ? "warn" : rec.status === "skipped" ? "neutral" : "danger"}
                />
                <span className="text-[11px] text-muted-foreground tabular-nums">{formatRelativeTimestamp(rec.at)}</span>
              </div>
            </SettingRow>
          ))}
        </div>
      ) : null}
    </SettingSection>
  );
}
