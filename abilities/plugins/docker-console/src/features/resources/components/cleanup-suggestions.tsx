import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Spin } from "@vetta-org/ui";
import type { ReactElement } from "react";
import { formatDiskBytes } from "../../../shared/formatters/quantities";
import { SectionHeading } from "../../../shared/components/section-heading";
import { TONE_FILL, TONE_TEXT, type Tone } from "../../../shared/state/container-tone";
import type { CleanupBound, CleanupSuggestion, CleanupSafety } from "../services/cleanup-plan";

const SAFETY_TONE: Record<CleanupSafety, Tone> = { safe: "ok", caution: "warn", risky: "danger" };

function reclaimableText(bound: CleanupBound, bytes: number, t: (key: string, params?: Record<string, string | number>) => string): string {
  if (bound === "at-least") return t("resources.cleanup.atLeast", { size: formatDiskBytes(bytes) });
  if (bound === "at-most") return t("resources.cleanup.atMost", { size: formatDiskBytes(bytes) });
  return bytes > 0 ? t("resources.cleanup.reclaimable", { size: formatDiskBytes(bytes) }) : t("resources.cleanup.noSpace");
}

export function CleanupSuggestions({ suggestions, pendingKey, onPrune, onAskAgent }: {
  suggestions: readonly CleanupSuggestion[];
  pendingKey: string | null;
  onPrune: (suggestion: CleanupSuggestion) => void;
  onAskAgent: () => void;
}): ReactElement {
  const { t } = useTranslation();

  return (
    <section>
      <SectionHeading title={t("resources.section.cleanup")} count={suggestions.length}>
        <Button variant="ghost" size="sm" onClick={onAskAgent} className="gap-1.5">
          <span aria-hidden="true" className="icon-[solar--magic-stick-linear] size-3.5" />
          {t("resources.cleanup.askAgent")}
        </Button>
      </SectionHeading>

      {suggestions.length === 0 ? (
        <div className="flex items-center gap-2 py-4 text-[12px] text-muted-foreground">
          <span aria-hidden="true" className="icon-[solar--check-circle-linear] size-4 text-emerald-600 dark:text-emerald-400" />
          {t("resources.cleanup.empty")}
        </div>
      ) : (
        <ul className="divide-y divide-foreground/[0.05]">
          {suggestions.map((suggestion) => {
            const tone = SAFETY_TONE[suggestion.safety];
            const title = t(`resources.suggestion.${suggestion.target}.title`);
            const busy = pendingKey === `prune:${suggestion.target}`;
            return (
              <li key={suggestion.target} className="flex flex-col gap-2 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${TONE_TEXT[tone]}`}>
                      <span aria-hidden="true" className={`size-1.5 rounded-full ${TONE_FILL[tone]}`} />
                      {t(`resources.safety.${suggestion.safety}`)}
                    </span>
                    <h3 className="text-[13px] font-medium text-foreground">{title}</h3>
                  </div>
                  <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{t(`resources.suggestion.${suggestion.target}.detail`)}</p>
                  <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted-foreground/80">{t(`resources.suggestion.${suggestion.target}.consequence`)}</p>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                    <span className="font-mono text-[12.5px] tabular-nums text-foreground/90">
                      {reclaimableText(suggestion.bound, suggestion.reclaimableBytes, t)}
                    </span>
                    <span>{t("resources.cleanup.items", { count: suggestion.items.length })}</span>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={pendingKey !== null}
                    aria-label={t("resources.cleanup.actionFor", { name: title })}
                    onClick={() => onPrune(suggestion)}
                    className="min-w-[5.5rem] shrink-0"
                  >
                    {busy ? (
                      <>
                        <Spin size="sm" className="text-muted-foreground" />
                        {t("resources.cleanup.busy")}
                      </>
                    ) : t("resources.cleanup.action")}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-1 flex items-start gap-2 border-t border-foreground/[0.05] pt-3 text-[11.5px] leading-relaxed">
        <span aria-hidden="true" className="mt-0.5 icon-[solar--shield-warning-linear] size-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <p className="text-muted-foreground">
          <span className="block font-medium text-foreground/85">{t("resources.cleanup.namedVolumesTitle")}</span>
          {t("resources.cleanup.namedVolumesBody")}
        </p>
      </div>
    </section>
  );
}
