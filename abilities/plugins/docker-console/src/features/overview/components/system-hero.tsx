import { useTranslation } from "@vetta-org/plugin-sdk";
import { type ReactElement, useMemo } from "react";
import type { EngineInfo } from "../../../domain/docker-types";
import { SectionHeading } from "../../../shared/components/section-heading";
import { formatClock } from "../../../shared/formatters/local-time";
import { formatBytes, formatPercent } from "../../../shared/formatters/quantities";
import { useAdaptiveCeiling } from "../hooks/use-adaptive-ceiling";
import { CPU_CEILINGS, MEMORY_CEILINGS, chartWindow, type ChartSample, type ChartWindow } from "../services/chart-scale";
import type { OverviewCounts } from "../services/overview-counts";
import type { SystemCapacity, SystemPoint } from "../services/system-metrics";
import { SystemChart } from "./system-chart";

function formatCores(value: number): string {
  if (value >= 10) return value.toFixed(1);
  return value.toFixed(2);
}

function formatCpuCeiling(value: number | null): string | null {
  if (value === null) return null;
  if (value >= 1) return formatPercent(value);
  return `${value.toFixed(value < 0.1 ? 2 : 1)}%`;
}

function maxValue(range: ChartWindow): number | null {
  if (range.samples.length === 0) return null;
  return range.samples.reduce((highest, sample) => Math.max(highest, sample.value), 0);
}

export function SystemHero({ engine, series, capacity, counts }: {
  engine: EngineInfo | null;
  series: readonly SystemPoint[];
  capacity: SystemCapacity;
  counts: OverviewCounts;
}): ReactElement {
  const { t, locale } = useTranslation();
  const cpus = Math.max(engine?.cpus ?? 1, 1);
  const cpuPoints = useMemo<ChartSample[]>(() => series.map((point) => ({ at: point.at, value: point.cpuPercent / cpus })), [series, cpus]);
  const memoryPoints = useMemo<ChartSample[]>(() => series.map((point) => ({ at: point.at, value: point.memoryBytes })), [series]);
  const cpuRange = useMemo(() => chartWindow(cpuPoints), [cpuPoints]);
  const memoryRange = useMemo(() => chartWindow(memoryPoints), [memoryPoints]);
  const cpuCeiling = useAdaptiveCeiling(maxValue(cpuRange), CPU_CEILINGS);
  const memoryCeiling = useAdaptiveCeiling(maxValue(memoryRange), MEMORY_CEILINGS);

  const latest = series[series.length - 1];
  const hasData = series.length > 0;
  const machineCpuPercent = latest ? latest.cpuPercent / cpus : 0;
  const usedCores = latest ? latest.cpuPercent / 100 : 0;
  const memoryBytes = latest?.memoryBytes ?? 0;

  return (
    <section aria-label={t("overview.system.title")}>
      <SectionHeading title={t("overview.system.title")} />
      <div className="mt-5 grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1fr)_220px]">
        <div className="flex min-w-0 flex-col gap-5">
          <MetricBlock
            label={t("overview.cpu")}
            value={hasData ? formatPercent(machineCpuPercent) : "—"}
            sub={t("overview.cpuUsed", { used: formatCores(usedCores), cores: engine?.cpus ?? 0 })}
            range={cpuRange}
            ceiling={cpuCeiling}
            ceilingLabel={formatCpuCeiling(cpuCeiling)}
            className="text-foreground"
            labelText={t("overview.cpu")}
            startClock={hasData ? formatClock(cpuRange.start, locale) : ""}
            endClock={hasData ? formatClock(cpuRange.end, locale) : ""}
          />
          <MetricBlock
            label={t("overview.memory")}
            value={hasData ? formatBytes(memoryBytes) : "—"}
            sub={t("overview.memoryOf", { total: formatBytes(capacity.memoryBytes) })}
            range={memoryRange}
            ceiling={memoryCeiling}
            ceilingLabel={memoryCeiling === null ? null : formatBytes(memoryCeiling)}
            className="text-muted-foreground"
            labelText={t("overview.memory")}
            startClock={hasData ? formatClock(memoryRange.start, locale) : ""}
            endClock={hasData ? formatClock(memoryRange.end, locale) : ""}
          />
        </div>
        <div className="flex flex-row gap-6 lg:flex-col lg:gap-0 lg:border-l lg:border-foreground/[0.08] lg:pl-8">
          <CountBlock label={t("overview.running")} value={counts.running} />
          <CountBlock label={t("overview.stopped")} value={counts.stopped} />
          <CountBlock label={t("overview.problems")} value={counts.problems} tone={counts.problems > 0 ? "danger" : undefined} />
        </div>
      </div>
    </section>
  );
}

function MetricBlock({ label, value, sub, range, ceiling, ceilingLabel, className, labelText, startClock, endClock }: {
  label: string;
  value: string;
  sub: string;
  range: ChartWindow;
  ceiling: number | null;
  ceilingLabel: string | null;
  className: string;
  labelText: string;
  startClock: string;
  endClock: string;
}): ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <div className="flex items-baseline gap-2.5">
          <span className="text-[11px] font-medium tracking-wide text-muted-foreground">{label}</span>
          <span className="font-mono text-[20px] leading-none tabular-nums tracking-tight text-foreground">{value}</span>
        </div>
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">{sub}</span>
      </div>
      <div className="flex items-stretch gap-2">
        <SystemChart range={range} ceiling={ceiling} label={labelText} className={`min-w-0 flex-1 ${className}`} />
        <div className="flex h-20 w-11 shrink-0 flex-col justify-between py-0.5 text-right font-mono text-[10px] tabular-nums text-muted-foreground/70">
          <span>{ceilingLabel ?? ""}</span>
          <span>0</span>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 pr-[52px] font-mono text-[10px] tabular-nums text-muted-foreground/60">
        <span>{startClock}</span>
        <span>{endClock}</span>
      </div>
    </div>
  );
}

function CountBlock({ label, value, tone }: { label: string; value: number; tone?: "danger" }): ReactElement {
  return (
    <div className="flex flex-col gap-1 lg:py-4 lg:first:pt-0 lg:last:pb-0 lg:[&:not(:first-child)]:border-t lg:[&:not(:first-child)]:border-foreground/[0.08]">
      <span className={`font-mono text-[26px] leading-none tabular-nums tracking-tight ${tone === "danger" ? "text-red-600 dark:text-red-400" : "text-foreground"}`}>
        {value}
      </span>
      <span className="text-[11px] text-muted-foreground">{label}</span>
    </div>
  );
}
