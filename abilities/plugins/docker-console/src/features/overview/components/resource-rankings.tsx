import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type { ContainerSummary } from "../../../domain/docker-types";
import { SectionHeading } from "../../../shared/components/section-heading";
import { formatBytes, formatPercent } from "../../../shared/formatters/quantities";
import type { RankedResource } from "../services/resource-ranking";

export function ResourceRankings({ cpu, memory, onOpen }: {
  cpu: readonly RankedResource[];
  memory: readonly RankedResource[];
  onOpen: (container: ContainerSummary) => void;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <section aria-label={t("overview.top.title")}>
      <SectionHeading title={t("overview.top.title")} />
      <div className="mt-3 grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2">
        <RankColumn title={t("overview.top.cpu")} hint={t("overview.top.cpuHint")} rows={cpu} empty={t("overview.top.empty")} format={(row) => formatPercent(row.sample.cpuPercent)} onOpen={onOpen} />
        <RankColumn title={t("overview.top.memory")} rows={memory} empty={t("overview.top.empty")} format={(row) => formatBytes(row.sample.memoryBytes)} onOpen={onOpen} />
      </div>
    </section>
  );
}

function RankColumn({ title, hint, rows, empty, format, onOpen }: {
  title: string;
  hint?: string;
  rows: readonly RankedResource[];
  empty: string;
  format: (row: RankedResource) => string;
  onOpen: (container: ContainerSummary) => void;
}): ReactElement {
  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <h3 className="text-[11px] font-medium tracking-wide text-muted-foreground/80">{title}</h3>
        {hint ? <span className="text-[10px] text-muted-foreground/60">{hint}</span> : null}
      </div>
      {rows.length === 0 ? (
        <p className="py-1.5 text-[12px] text-muted-foreground">{empty}</p>
      ) : (
        <ul className="-mx-2">
          {rows.map((row) => (
            <li key={row.container.id}>
              <button
                type="button"
                onClick={() => onOpen(row.container)}
                className="group flex w-full flex-col gap-1.5 rounded-md px-2 py-1.5 text-left outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:bg-foreground/[0.05]"
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate font-mono text-[11.5px] text-foreground/85 group-hover:text-foreground">{row.container.name}</span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">{format(row)}</span>
                </span>
                <span className="block h-[3px] w-full overflow-hidden rounded-full bg-foreground/[0.07]">
                  <span className="block h-full rounded-full bg-foreground/55 transition-[width] duration-500" style={{ width: `${Math.round(row.ratio * 100)}%` }} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
