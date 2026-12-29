import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Spin } from "@vetta-org/ui";
import { useEffect, useMemo, useState, type ReactElement } from "react";
import type { ResourceState } from "../../../domain/docker-store";
import type { ContainerSummary, NetworkSummary } from "../../../domain/docker-types";
import { formatRelative } from "../../../shared/formatters/local-time";
import { formatDiskBytes } from "../../../shared/formatters/quantities";
import { SectionHeading } from "../../../shared/components/section-heading";
import { totalReclaimable } from "../services/cleanup-plan";
import { storageBreakdown } from "../services/storage-breakdown";
import { CompositionBar, type CompositionPart } from "./composition-bar";

const PART_KEYS = ["images", "volumes", "containers", "buildCache"] as const;

export function StorageSummary({ resources, containers, networks, onRefresh }: {
  resources: ResourceState;
  containers: readonly ContainerSummary[];
  networks: readonly NetworkSummary[];
  onRefresh: () => void;
}): ReactElement {
  const { t, locale } = useTranslation();
  const [now, setNow] = useState(() => Date.now());
  const disk = resources.disk!;
  const loading = resources.status === "loading";

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const breakdown = useMemo(() => storageBreakdown(disk), [disk]);
  const reclaimable = useMemo(() => totalReclaimable(disk, containers, networks), [disk, containers, networks]);

  const parts: CompositionPart[] = useMemo(() => [
    { key: "images", label: t("resources.category.images"), bytes: breakdown.images, colorClass: "bg-[var(--context-segment-1)]" },
    { key: "volumes", label: t("resources.category.volumes"), bytes: breakdown.volumes, colorClass: "bg-[var(--context-segment-2)]" },
    { key: "containers", label: t("resources.category.containers"), bytes: breakdown.containers, colorClass: "bg-[var(--context-segment-3)]" },
    { key: "buildCache", label: t("resources.category.buildCache"), bytes: breakdown.buildCache, colorClass: "bg-[var(--context-segment-4)]" }
  ], [breakdown, t]);

  return (
    <section>
      <SectionHeading title={t("resources.section.usage")}>
        <div className="flex items-center gap-2">
          {loading ? (
            <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Spin size="sm" className="text-muted-foreground" />
              {t("resources.usage.loadingShort")}
            </span>
          ) : null}
          {resources.loadedAt ? (
            <span className="text-[11px] text-muted-foreground/80">{t("resources.usage.updated", { time: formatRelative(resources.loadedAt, locale, now) })}</span>
          ) : null}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("resources.usage.refresh")}
            title={t("resources.usage.refresh")}
            disabled={loading}
            onClick={onRefresh}
          >
            <span aria-hidden="true" className={`icon-[solar--refresh-linear] size-3.5 ${loading ? "motion-safe:animate-spin" : ""}`} />
          </Button>
        </div>
      </SectionHeading>

      <div className="pt-4 pb-5">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
              <span className="font-mono text-[30px] leading-none font-medium tracking-tight tabular-nums text-foreground">{formatDiskBytes(breakdown.total)}</span>
              <span className="text-[12px] text-muted-foreground">{t("resources.usage.used")}</span>
            </div>
            <div className="mt-4">
              <CompositionBar parts={parts} total={breakdown.total} label={t("resources.usage.barLabel")} />
            </div>
            <div className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-4">
              {PART_KEYS.map((key, index) => {
                const part = parts[index]!;
                const percent = breakdown.total > 0 ? Math.round((part.bytes / breakdown.total) * 100) : 0;
                return (
                  <div key={key} className="flex min-w-0 items-center gap-2 text-[11px]">
                    <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${part.colorClass}`} />
                    <span className="truncate text-muted-foreground">{part.label}</span>
                    <span className="ml-auto shrink-0 font-mono text-[11.5px] tabular-nums text-foreground/90">{formatDiskBytes(part.bytes)}</span>
                    <span className="w-8 shrink-0 text-right font-mono text-[10.5px] tabular-nums text-muted-foreground/70">{percent}%</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex shrink-0 flex-col gap-1 lg:items-end">
            <span className="text-[11px] text-muted-foreground">{t("resources.usage.reclaimableLabel")}</span>
            <span className="font-mono text-[22px] leading-none font-medium tracking-tight tabular-nums text-foreground">≈ {formatDiskBytes(reclaimable)}</span>
          </div>
        </div>

        {resources.status === "failed" ? (
          <div role="status" className="mt-4 flex flex-wrap items-center gap-2 text-[12px] text-amber-600 dark:text-amber-400">
            <span aria-hidden="true" className="icon-[solar--danger-triangle-linear] size-4 shrink-0" />
            <span>{t("resources.usage.failed")}</span>
            <Button variant="ghost" size="xs" onClick={onRefresh}>{t("common.retry")}</Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
