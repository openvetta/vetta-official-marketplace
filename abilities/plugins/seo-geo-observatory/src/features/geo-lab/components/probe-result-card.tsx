import { useState } from "react";
import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, cn } from "@vetta-org/ui";
import type { GeoProbeRun } from "../../../domain/observatory-types";
import { StatusDot } from "../../../shared/components/status-dot";
import { formatRelativeTimestamp } from "../../../shared/formatters/metric-formatters";

export interface ProbeResultCardProps {
  run: GeoProbeRun;
  isLast?: boolean;
}

export function ProbeResultCard({ run, isLast = false }: ProbeResultCardProps) {
  const { t } = useTranslation();
  const [showRaw, setShowRaw] = useState(false);

  const verified = run.citations.filter((c) => c.reachable);
  const broken = run.citations.filter((c) => !c.reachable);

  return (
    <div
      className={cn(
        "relative px-4 py-3.5 space-y-2",
        !isLast && "after:absolute after:inset-x-4 after:bottom-0 after:h-px after:bg-border/60 dark:after:bg-border",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0 flex-1">
          <div className="text-[13px] font-medium text-foreground">{run.promptText}</div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
            <StatusDot
              label={run.brandMentioned ? `${t("geoLab.mentions")} (${run.mentionCount}x)` : t("geoLab.notMentioned")}
              tone={run.brandMentioned ? "success" : "danger"}
              className="text-[11px]"
            />
            <span>{run.cluster}</span>
            <span>{run.sentiment}</span>
            <span className="font-mono">{run.modelKey}</span>
            <span>{formatRelativeTimestamp(run.probedAt)}</span>
          </div>
        </div>
        <Button type="button" variant="ghost" size="xs" onClick={() => setShowRaw((prev) => !prev)}>
          {t("geoLab.rawAnswer")}
        </Button>
      </div>

      {run.competitorsMentioned.length > 0 ? (
        <div className="text-[11px] text-muted-foreground">
          {t("geoLab.competitorsFound")}:{" "}
          <span className="text-foreground">{run.competitorsMentioned.join(", ")}</span>
        </div>
      ) : null}

      {verified.length > 0 || broken.length > 0 ? (
        <div className="flex flex-wrap gap-3 text-[11px]">
          {verified.map((c) => (
            <span key={c.url} className="font-mono text-emerald-600 dark:text-emerald-400">
              {c.domain}
              {c.isOwnDomain ? " ★" : ""} ({c.statusCode})
            </span>
          ))}
          {broken.map((c) => (
            <span key={c.url} className="font-mono text-destructive">
              {c.url} ({c.statusCode ?? "unreachable"})
            </span>
          ))}
        </div>
      ) : null}

      {showRaw ? (
        <div className="rounded-xl bg-muted/50 p-3.5 text-[12px] whitespace-pre-wrap leading-relaxed text-foreground/90 max-h-64 overflow-y-auto">
          {run.rawAnswer}
        </div>
      ) : null}
    </div>
  );
}
