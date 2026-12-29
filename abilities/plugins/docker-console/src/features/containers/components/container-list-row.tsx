import { useTranslation } from "@vetta-org/plugin-sdk";
import { memo, type ReactElement } from "react";
import { STATS_HISTORY } from "../../../domain/docker-store";
import type { ContainerSummary, StatsSample } from "../../../domain/docker-types";
import { StatusDot } from "../../../shared/components/status-dot";
import { Sparkline } from "../../../shared/components/sparkline";
import { formatSpan } from "../../../shared/formatters/local-time";
import { formatBytes, formatPercent } from "../../../shared/formatters/quantities";
import { TONE_TEXT } from "../../../shared/state/container-tone";
import { containerStatus } from "../services/container-status";

export const ContainerListRow = memo(function ContainerListRow({ container, samples, selected, isProtected, onSelect }: {
  container: ContainerSummary;
  samples: readonly StatsSample[];
  selected: boolean;
  isProtected: boolean;
  onSelect: (name: string) => void;
}): ReactElement {
  const { t } = useTranslation();
  const status = containerStatus(container);
  const statusLabel = t(status.key, status.params);
  const latest = samples.at(-1) ?? null;
  const running = container.state === "running" || container.state === "paused" || container.state === "restarting";
  const startedAt = container.startedAt ? Date.parse(container.startedAt) : Number.NaN;
  const uptime = running && Number.isFinite(startedAt) ? formatSpan(Date.now() - startedAt) : null;
  const memoryPressure = latest && latest.memoryLimitBytes > 0 ? latest.memoryBytes / latest.memoryLimitBytes : 0;

  return (
    <button
      type="button"
      aria-current={selected ? "true" : undefined}
      onClick={() => onSelect(container.name)}
      className={`flex w-full flex-col gap-1 rounded-lg px-2 py-1.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${selected ? "bg-accent/70" : "hover:bg-accent/40"}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <StatusDot tone={status.tone} label={statusLabel} />
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-foreground/90" title={container.name}>{container.name}</span>
        {isProtected ? (
          <span aria-label={t("containers.protected.badge")} title={t("containers.protected.badge")} className="icon-[solar--shield-check-linear] size-3.5 shrink-0 text-muted-foreground/70" />
        ) : null}
        <span className={`shrink-0 text-[10.5px] font-medium ${TONE_TEXT[status.tone]}`}>{statusLabel}</span>
      </div>
      <div className="flex min-w-0 items-center gap-2 pl-3.5">
        <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground/80" title={container.image}>{container.image}</span>
        {running ? (
          <>
            {uptime ? <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-muted-foreground/70">{uptime}</span> : null}
            <span className="flex shrink-0 items-center gap-1.5 font-mono text-[10.5px] tabular-nums">
              {latest ? (
                <>
                  <span className="inline-block w-10 text-right text-muted-foreground">{formatPercent(latest.cpuPercent)}</span>
                  <span className={`inline-block w-12 text-right ${memoryPressure >= 0.9 ? TONE_TEXT.danger : memoryPressure >= 0.75 ? TONE_TEXT.warn : "text-muted-foreground"}`}>
                    {formatBytes(latest.memoryBytes)}
                  </span>
                  <Sparkline values={samples.map((sample) => sample.cpuPercent)} capacity={STATS_HISTORY} className="h-3.5 w-8 shrink-0 text-foreground/50" />
                </>
              ) : (
                <>
                  <span aria-hidden="true" className="inline-block w-10 text-right text-muted-foreground/40">—</span>
                  <span aria-hidden="true" className="inline-block w-12 text-right text-muted-foreground/40">—</span>
                  <Sparkline values={[]} capacity={STATS_HISTORY} className="h-3.5 w-8 shrink-0 text-foreground/30" />
                </>
              )}
            </span>
          </>
        ) : null}
      </div>
    </button>
  );
});
