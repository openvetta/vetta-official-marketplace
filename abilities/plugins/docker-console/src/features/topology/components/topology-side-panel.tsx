import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import type { ReactElement, ReactNode } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { ContainerSummary, EngineInfo, StatsSample } from "../../../domain/docker-types";
import { SectionHeading } from "../../../shared/components/section-heading";
import { StatusDot } from "../../../shared/components/status-dot";
import { formatBytes, formatPercent } from "../../../shared/formatters/quantities";
import { containerTone } from "../../../shared/state/container-tone";
import type { TopologyLayout } from "../services/topology-layout";

export function TopologySidePanel({ deck, selected, sample, engine, layout, onClear }: {
  deck: ConsoleDeck;
  selected: ContainerSummary | null;
  sample: StatsSample | null;
  engine: EngineInfo | null;
  layout: TopologyLayout;
  onClear: () => void;
}): ReactElement {
  const { t } = useTranslation();

  if (!selected) {
    const networks = new Set(layout.nodes.flatMap((node) => node.container.networks.map((network) => network.name)));
    const ports = new Set(layout.nodes.flatMap((node) => node.container.ports
      .filter((port) => port.hostPort !== null && port.hostPort > 0)
      .map((port) => `${node.id}:${port.hostPort}:${port.containerPort}`)));
    return (
      <aside aria-label={t("topology.side.summary")} className="flex h-full min-h-0 w-[240px] shrink-0 flex-col overflow-y-auto border-l border-foreground/[0.08] xl:w-[268px]">
        <div className="px-4 pt-3">
          <SectionHeading title={t("topology.side.summary")} />
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-4 px-4 py-4">
          <SummaryCount label={t("topology.side.projects")} value={layout.groups.length} />
          <SummaryCount label={t("topology.side.containers")} value={layout.nodes.length} />
          <SummaryCount label={t("topology.side.networks")} value={networks.size} />
          <SummaryCount label={t("topology.side.ports")} value={ports.size} />
        </div>
        <div className="px-4">
          <SectionHeading title={t("topology.side.legend")} />
        </div>
        <ul className="flex flex-col gap-2 px-4 py-3 text-[11.5px] text-foreground/80">
          <LegendRow label={t("topology.side.legendDepends")}>
            <svg width="28" height="10" viewBox="0 0 28 10" aria-hidden="true">
              <line x1="1" y1="5" x2="23" y2="5" className="stroke-foreground/50" strokeWidth="1" />
              <path d="M22 2 L27 5 L22 8" fill="none" className="stroke-foreground/50" strokeWidth="1" />
            </svg>
          </LegendRow>
          <LegendRow label={t("topology.side.legendVolume")}>
            <svg width="28" height="10" viewBox="0 0 28 10" aria-hidden="true">
              <line x1="1" y1="5" x2="27" y2="5" className="stroke-foreground/55" strokeWidth="1.5" strokeDasharray="7 4" />
            </svg>
          </LegendRow>
          <LegendRow label={t("topology.side.legendNetwork")}>
            <svg width="28" height="10" viewBox="0 0 28 10" aria-hidden="true">
              <line x1="1" y1="8" x2="27" y2="8" className="stroke-foreground/35" strokeWidth="1" />
              <line x1="14" y1="1" x2="14" y2="8" className="stroke-foreground/35" strokeWidth="1" />
              <circle cx="14" cy="8" r="1.5" className="fill-foreground/40" />
            </svg>
          </LegendRow>
          <LegendRow label={t("topology.side.legendPort")}>
            <svg width="28" height="10" viewBox="0 0 28 10" aria-hidden="true">
              <rect x="1" y="2" width="12" height="6" rx="2" className="fill-background stroke-foreground/30" strokeWidth="1" />
              <line x1="13" y1="5" x2="27" y2="5" className="stroke-foreground/40" strokeWidth="1" />
            </svg>
          </LegendRow>
          <LegendRow label={t("topology.side.legendFlow")}>
            <svg width="28" height="10" viewBox="0 0 28 10" aria-hidden="true">
              <line x1="1" y1="5" x2="27" y2="5" className="stroke-foreground/55 dc-topology-flow" strokeWidth="1" strokeDasharray="1.5 4.5" strokeLinecap="round" />
            </svg>
          </LegendRow>
        </ul>
        <p className="mt-auto px-4 pb-4 pt-2 text-[11px] leading-relaxed text-muted-foreground">{t("topology.side.hint")}</p>
      </aside>
    );
  }

  const tone = containerTone(selected);
  const stateText = selected.health
    ? t(`topology.health.${selected.health}`)
    : selected.state === "exited"
      ? `${t("topology.state.exited")} · ${t("topology.exit", { code: selected.exitCode })}`
      : t(`topology.state.${selected.state}`);
  const usedMemory = sample?.memoryBytes ?? 0;
  const memoryLimit = selected.memoryLimitBytes > 0
    ? selected.memoryLimitBytes
    : sample?.memoryLimitBytes || engine?.memoryBytes || 0;
  const memoryRatio = memoryLimit > 0 ? Math.min(Math.max(usedMemory / memoryLimit, 0), 1) : 0;
  const ports = selected.ports.filter((port) => port.hostPort !== null && port.hostPort > 0);
  const volumes = [...new Set(selected.mounts.filter((mount) => mount.type === "volume" && mount.name).map((mount) => mount.name!))];
  const projectLine = selected.compose
    ? `${selected.compose.project} / ${selected.compose.service}`
    : t("topology.focus.standalone");

  return (
    <aside aria-label={selected.name} className="flex h-full min-h-0 w-[240px] shrink-0 flex-col overflow-y-auto border-l border-foreground/[0.08] xl:w-[268px]">
      <div className="flex items-start gap-2.5 px-4 pb-3 pt-4">
        <span className="pt-1.5"><StatusDot tone={tone} /></span>
        <div className="min-w-0 flex-1">
          <p className="break-all font-mono text-[12.5px] font-medium leading-snug text-foreground">{selected.name}</p>
          <p className="mt-0.5 truncate text-[11px] text-muted-foreground" title={projectLine}>{projectLine}</p>
        </div>
        <button
          type="button"
          aria-label={t("topology.detail.clear")}
          title={t("topology.detail.clear")}
          onClick={onClear}
          className="shrink-0 rounded-md p-1 text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.05] hover:text-foreground focus-visible:bg-foreground/[0.06]"
        >
          <span aria-hidden="true" className="icon-[solar--close-linear] block size-3.5" />
        </button>
      </div>
      <div className="border-t border-foreground/[0.08]" />

      <dl className="flex flex-col gap-2 px-4 py-3 text-[11.5px]">
        <DetailRow label={t("topology.detail.state")}>{stateText}</DetailRow>
        <DetailRow label={t("topology.detail.image")} mono>{selected.image}</DetailRow>
        <DetailRow label={t("topology.detail.cpu")} mono>{sample ? formatPercent(sample.cpuPercent) : "—"}</DetailRow>
        <div className="grid grid-cols-[88px_minmax(0,1fr)] items-start gap-x-3">
          <dt className="pt-0.5 text-muted-foreground">{t("topology.detail.memory")}</dt>
          <dd className="min-w-0">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono tabular-nums text-foreground/90">{sample ? formatBytes(usedMemory) : "—"}</span>
              {memoryLimit > 0 ? <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">/ {formatBytes(memoryLimit)}</span> : null}
            </div>
            {memoryLimit > 0 ? (
              <span className="mt-1.5 block h-[3px] w-full overflow-hidden rounded-full bg-foreground/[0.07]">
                <span className="block h-full rounded-full bg-foreground/55 transition-[width] duration-500" style={{ width: `${Math.round(memoryRatio * 100)}%` }} />
              </span>
            ) : null}
          </dd>
        </div>
        <DetailRow label={t("topology.detail.restarts")} mono>{selected.restartCount}</DetailRow>
      </dl>

      <div className="border-t border-foreground/[0.08]" />
      <dl className="flex flex-col gap-2.5 px-4 py-3 text-[11.5px]">
        <DetailRow label={t("topology.detail.networks")} mono>{selected.networks.map((network) => network.name).join(", ") || t("topology.detail.none")}</DetailRow>
        <DetailRow label={t("topology.detail.ports")} mono>
          {ports.length
            ? ports.map((port) => `${port.hostIp ? `${port.hostIp}:` : ""}${port.hostPort} → ${port.containerPort}/${port.protocol}`).join("\n")
            : t("topology.detail.none")}
        </DetailRow>
        <DetailRow label={t("topology.detail.depends")} mono>{selected.compose?.dependsOn.join(", ") || t("topology.detail.none")}</DetailRow>
        <DetailRow label={t("topology.detail.volumes")} mono>{volumes.join(", ") || t("topology.detail.none")}</DetailRow>
      </dl>

      <div className="mt-auto px-4 pb-4 pt-2">
        <Button variant="secondary" size="sm" className="w-full" onClick={() => deck.open({ tab: "containers", container: selected.name })}>
          {t("topology.detail.open")}
          <span aria-hidden="true" className="icon-[solar--arrow-right-linear] size-3.5" />
        </Button>
      </div>
    </aside>
  );
}

function SummaryCount({ label, value }: { label: string; value: number }): ReactElement {
  return (
    <div className="flex flex-col gap-1">
      <span className="font-mono text-[20px] leading-none tabular-nums tracking-tight text-foreground">{value}</span>
      <span className="text-[11px] text-muted-foreground">{label}</span>
    </div>
  );
}

function LegendRow({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <li className="flex items-center gap-2.5">
      <span className="flex w-7 shrink-0 items-center">{children}</span>
      <span>{label}</span>
    </li>
  );
}

function DetailRow({ label, mono, children }: { label: string; mono?: boolean; children: ReactNode }): ReactElement {
  return (
    <div className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={`min-w-0 break-words text-foreground/90 ${mono ? "whitespace-pre-line font-mono text-[11px]" : ""}`}>{children}</dd>
    </div>
  );
}
