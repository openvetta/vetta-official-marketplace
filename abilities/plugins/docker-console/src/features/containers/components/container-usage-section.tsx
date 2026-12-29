import { useTranslation } from "@vetta-org/plugin-sdk";
import { Spin } from "@vetta-org/ui";
import { useMemo, type ReactElement } from "react";
import { STATS_HISTORY } from "../../../domain/docker-store";
import type { ContainerSummary, StatsSample } from "../../../domain/docker-types";
import { EmptyState } from "../../../shared/components/empty-state";
import { MeterBar } from "../../../shared/components/meter-bar";
import { SectionHeading } from "../../../shared/components/section-heading";
import { Sparkline } from "../../../shared/components/sparkline";
import { formatBytes, formatPercent, formatRate } from "../../../shared/formatters/quantities";
import { deriveRates, memoryRatio, memoryTone } from "../services/stats-series";

function RateChart({ title, value, series, capacity }: { title: string; value: number; series: readonly number[]; capacity: number }): ReactElement {
  return (
    <section>
      <SectionHeading title={title} />
      <div className="mt-2 font-mono text-[15px] tabular-nums tracking-tight text-foreground">{formatRate(value)}</div>
      <Sparkline values={series} capacity={capacity} className="mt-1.5 h-12 w-full text-foreground/60" label={title} />
    </section>
  );
}

export function ContainerUsageSection({ container, samples }: { container: ContainerSummary; samples: readonly StatsSample[] }): ReactElement {
  const { t } = useTranslation();
  const rates = useMemo(() => deriveRates(samples), [samples]);
  const cpuSeries = useMemo(() => samples.map((sample) => sample.cpuPercent), [samples]);
  const memorySeries = useMemo(() => samples.map((sample) => sample.memoryBytes), [samples]);
  const latest = samples.at(-1) ?? null;

  if (!latest) {
    const active = container.state === "running" || container.state === "paused";
    return active ? (
      <EmptyState icon="icon-[solar--pulse-2-linear]" title={t("containers.usage.loading")} detail={t("containers.usage.loadingDetail")}>
        <Spin size="sm" label={t("containers.usage.loading")} className="text-muted-foreground" />
      </EmptyState>
    ) : (
      <EmptyState icon="icon-[solar--pulse-2-linear]" title={t("containers.usage.stopped")} detail={t("containers.usage.stoppedDetail")} />
    );
  }

  const limit = latest.memoryLimitBytes;
  const ratio = memoryRatio(latest);
  const peak = cpuSeries.reduce((highest, value) => Math.max(highest, value), 0);
  const latestRate = rates.at(-1) ?? { at: latest.at, networkRx: 0, networkTx: 0, blockRead: 0, blockWrite: 0 };
  // Fill the width as history grows, then roll at the store limit.
  const capacity = Math.min(STATS_HISTORY, Math.max(samples.length, 2));

  return (
    <div className="h-full overflow-y-auto px-5 py-4">
      <div className="grid grid-cols-2 gap-x-8 gap-y-5">
        <section>
          <SectionHeading title={t("containers.usage.cpu")} />
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="font-mono text-[20px] tabular-nums tracking-tight text-foreground">{formatPercent(latest.cpuPercent)}</span>
            <span className="text-[11px] text-muted-foreground">{t("containers.usage.peak", { value: formatPercent(peak) })}</span>
          </div>
          <p className="mb-2 text-[10.5px] text-muted-foreground/70">{t("containers.usage.cpuHint")}</p>
          <Sparkline values={cpuSeries} capacity={capacity} className="h-16 w-full text-foreground/70" label={t("containers.usage.cpu")} />
        </section>
        <section>
          <SectionHeading title={t("containers.usage.memory")} />
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="font-mono text-[20px] tabular-nums tracking-tight text-foreground">{formatBytes(latest.memoryBytes)}</span>
            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
              {limit > 0 ? t("containers.usage.memoryLimit", { value: formatBytes(limit) }) : t("containers.limits.unlimited")}
            </span>
          </div>
          <div className="mb-2 mt-2">
            {limit > 0 ? <MeterBar value={ratio} tone={memoryTone(ratio)} label={t("containers.usage.memory")} /> : <div className="h-1" />}
          </div>
          <Sparkline
            values={memorySeries}
            max={limit > 0 ? limit : undefined}
            capacity={capacity}
            className="h-16 w-full text-foreground/70"
            label={t("containers.usage.memory")}
          />
        </section>
        <RateChart title={t("containers.usage.networkRx")} value={latestRate.networkRx} series={rates.map((point) => point.networkRx)} capacity={capacity} />
        <RateChart title={t("containers.usage.networkTx")} value={latestRate.networkTx} series={rates.map((point) => point.networkTx)} capacity={capacity} />
        <RateChart title={t("containers.usage.blockRead")} value={latestRate.blockRead} series={rates.map((point) => point.blockRead)} capacity={capacity} />
        <RateChart title={t("containers.usage.blockWrite")} value={latestRate.blockWrite} series={rates.map((point) => point.blockWrite)} capacity={capacity} />
      </div>
      <p className="mt-5 font-mono text-[10.5px] tabular-nums text-muted-foreground/70">{t("containers.usage.pids", { count: latest.pids })}</p>
    </div>
  );
}
