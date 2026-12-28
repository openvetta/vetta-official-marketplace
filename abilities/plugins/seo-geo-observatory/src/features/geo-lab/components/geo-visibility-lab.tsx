import { useEffect, useState } from "react";
import { ModelPicker, useTranslation } from "@vetta-org/plugin-sdk";
import { SettingRow, SettingSection } from "@vetta-org/theme-ui/plugin-ui";
import { Button, INPUT_FILL_CLASS, Input, TEXTAREA_FILL_CLASS, cn } from "@vetta-org/ui";
import type { BrandProfile, GeoProbeRun, GeoPromptItem } from "../../../domain/observatory-types";
import { EmptyStatePanel } from "../../../shared/components/empty-state-panel";
import { MetricTile } from "../../../shared/components/metric-tile";
import { formatPercent } from "../../../shared/formatters/metric-formatters";
import { ProbeResultCard } from "./probe-result-card";

export interface GeoVisibilityLabProps {
  brand: BrandProfile;
  probes: GeoProbeRun[];
  busyProbe: boolean;
  onAddPrompt: (cluster: string, text: string) => void;
  onRemovePrompt: (promptId: string) => void;
  onRunProbe: (prompts: GeoPromptItem[], modelKey: string | null) => void;
  onUpdateCompetitors: (rawLines: string) => void;
  onAskAiGenerate: () => void;
}

export function GeoVisibilityLab({
  brand,
  probes,
  busyProbe,
  onAddPrompt,
  onRemovePrompt,
  onRunProbe,
  onUpdateCompetitors,
  onAskAiGenerate,
}: GeoVisibilityLabProps) {
  const { t } = useTranslation();
  const [modelKey, setModelKey] = useState<string | null>(null);
  const [cluster, setCluster] = useState("选型对比");
  const [promptText, setPromptText] = useState("");
  const [compDraft, setCompDraft] = useState(
    brand.competitors.map((c) => `${c.name}|${c.domains[0] ?? ""}`).join("\n"),
  );

  useEffect(() => {
    setCompDraft(brand.competitors.map((c) => `${c.name}|${c.domains[0] ?? ""}`).join("\n"));
  }, [brand.id, brand.competitors]);

  const mentionRate = probes.length > 0 ? probes.filter((p) => p.brandMentioned).length / probes.length : null;
  const ownVerified = probes.reduce((sum, p) => sum + p.citations.filter((c) => c.reachable && c.isOwnDomain).length, 0);

  const handleAdd = () => {
    if (!promptText.trim()) return;
    onAddPrompt(cluster.trim() || "General", promptText.trim());
    setPromptText("");
  };

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[20px] font-semibold tracking-tight text-foreground">
            {t("geoLab.title")} · {brand.name}
          </h1>
          <p className="text-[12px] text-muted-foreground">{t("geoLab.disclaimer")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={onAskAiGenerate}>
            {t("geoLab.aiGeneratePrompts")}
          </Button>
          <ModelPicker
            value={modelKey}
            onChange={setModelKey}
            emptyOption={{ label: t("geoLab.followDefaultModel") }}
            placeholder={t("geoLab.modelLabel")}
            variant="field"
          />
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={busyProbe || brand.prompts.length === 0}
            onClick={() => onRunProbe(brand.prompts.slice(0, 5), modelKey)}
          >
            {busyProbe ? t("geoLab.running") : `${t("geoLab.runProbe")} (${Math.min(brand.prompts.length, 5)})`}
          </Button>
        </div>
      </header>

      <div className="grid grid-cols-3 gap-4">
        <MetricTile
          label={t("overview.mentionRate")}
          value={formatPercent(mentionRate)}
          progress={mentionRate !== null ? Math.round(mentionRate * 100) : null}
          caption={t("overview.samplesCount", { count: probes.length })}
        />
        <MetricTile
          label={t("overview.citationShare")}
          value={ownVerified}
          caption={t("geoLab.verifiedUrls")}
        />
        <MetricTile
          label={t("geoLab.trackedSummary")}
          value={`${brand.prompts.length} / ${brand.competitors.length}`}
          caption={t("geoLab.sharedAcrossBrand", { brand: brand.name })}
        />
      </div>

      <SettingSection section={{ id: "geo-prompts", title: t("geoLab.queueTitle") }}>
        <div className="p-4 flex flex-wrap gap-2">
          <Input
            value={cluster}
            onChange={(e) => setCluster(e.target.value)}
            placeholder={t("geoLab.clusterPlaceholder")}
            className={cn(INPUT_FILL_CLASS, "w-32")}
          />
          <Input
            value={promptText}
            onChange={(e) => setPromptText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleAdd()}
            placeholder={t("geoLab.promptPlaceholder")}
            className={cn(INPUT_FILL_CLASS, "flex-1 min-w-[200px]")}
          />
          <Button type="button" variant="secondary" size="sm" onClick={handleAdd}>
            {t("geoLab.addPrompt")}
          </Button>
        </div>

        {brand.prompts.length > 0 ? (
          <div className="border-t border-border/50">
            {brand.prompts.map((p, idx) => (
              <SettingRow key={p.id} title={p.text} description={p.cluster} border={idx < brand.prompts.length - 1}>
                <div className="flex items-center gap-1.5">
                  <Button type="button" variant="field" size="xs" disabled={busyProbe} onClick={() => onRunProbe([p], modelKey)}>
                    {t("geoLab.probeOne")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="hover:text-destructive"
                    onClick={() => onRemovePrompt(p.id)}
                  >
                    <span className="icon-[solar--trash-bin-minimalistic-linear] size-3.5" />
                  </Button>
                </div>
              </SettingRow>
            ))}
          </div>
        ) : (
          <div className="px-4 pb-4 text-[12px] text-muted-foreground">{t("geoLab.queueEmpty")}</div>
        )}
      </SettingSection>

      <SettingSection section={{ id: "geo-competitors", title: t("geoLab.competitorsTitle") }} description={t("geoLab.competitorsHint")}>
        <div className="p-4 space-y-3">
          <textarea
            rows={3}
            value={compDraft}
            onChange={(e) => setCompDraft(e.target.value)}
            placeholder={t("dialog.competitorsPlaceholder")}
            className={cn(TEXTAREA_FILL_CLASS, "w-full rounded-xl px-3.5 py-2.5 text-[12px] font-mono")}
          />
          <div className="flex justify-end">
            <Button type="button" variant="secondary" size="sm" onClick={() => onUpdateCompetitors(compDraft)}>
              {t("geoLab.saveCompetitors")}
            </Button>
          </div>
        </div>
      </SettingSection>

      {probes.length > 0 ? (
        <SettingSection section={{ id: "geo-archive", title: `${t("geoLab.archiveTitle")} (${probes.length})` }}>
          {probes.slice(0, 20).map((run, idx) => (
            <ProbeResultCard key={run.id} run={run} isLast={idx === Math.min(probes.length, 20) - 1} />
          ))}
        </SettingSection>
      ) : (
        <EmptyStatePanel
          iconClass="icon-[solar--stars-minimalistic-linear]"
          title={t("geoLab.emptyTitle")}
          description={t("geoLab.emptyDesc")}
          action={
            <Button type="button" variant="primary" size="sm" onClick={onAskAiGenerate}>
              {t("geoLab.aiGeneratePrompts")}
            </Button>
          }
        />
      )}
    </div>
  );
}
