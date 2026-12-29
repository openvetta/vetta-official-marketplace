import { useTranslation } from "@vetta-org/plugin-sdk";
import { type Dispatch, type PointerEvent as ReactPointerEvent, type ReactElement, type SetStateAction, useId, useMemo, useRef } from "react";
import type { ContainerSummary, StatsSample } from "../../../domain/docker-types";
import { formatPercent } from "../../../shared/formatters/quantities";
import { containerTone, type Tone } from "../../../shared/state/container-tone";
import type { CanvasView } from "../services/canvas-view";
import type { TopologyLayout, TopologyNode } from "../services/topology-layout";
import { hasTraffic } from "../services/topology-traffic";

const TONE_DOT: Record<Tone, string> = {
  ok: "fill-emerald-500",
  warn: "fill-amber-500",
  danger: "fill-red-500",
  busy: "fill-sky-500",
  off: "fill-foreground/30"
};

const FLOW_STYLE = `
@keyframes dc-topology-flow { to { stroke-dashoffset: -18; } }
.dc-topology-flow { animation: dc-topology-flow 1.5s linear infinite; }
@media (prefers-reduced-motion: reduce) { .dc-topology-flow { animation: none; } }
`;

interface Relation {
  relatedNodes: Set<string>;
  relatedEdges: Set<string>;
  relatedBuses: Set<string>;
  relatedBridges: Set<string>;
}

function shortName(name: string, max = 25): string {
  return name.length <= max ? name : `${name.slice(0, max - 1)}…`;
}

function nodeStroke(tone: Tone, selected: boolean, hovered: boolean): string {
  if (selected) return "stroke-foreground/60";
  if (hovered) return "stroke-foreground/35";
  if (tone === "danger") return "stroke-red-500/45";
  if (tone === "warn") return "stroke-amber-500/40";
  return "stroke-foreground/[0.12]";
}

function stateShort(container: ContainerSummary, t: (key: string) => string): string {
  if (container.health) return t(`topology.health.${container.health}`);
  if (container.state === "exited") return `${t("topology.state.exited")} ${container.exitCode}`;
  return t(`topology.state.${container.state}`);
}

export function TopologyCanvas({ layout, latest, trafficRates, selectedId, hoveredId, onHover, onSelect, view, setView, viewportRef, reducedMotion }: {
  layout: TopologyLayout;
  latest: ReadonlyMap<string, StatsSample>;
  trafficRates: ReadonlyMap<string, number>;
  selectedId: string | null;
  hoveredId: string | null;
  onHover: (id: string | null) => void;
  onSelect: (id: string | null) => void;
  view: CanvasView;
  setView: Dispatch<SetStateAction<CanvasView>>;
  viewportRef: (node: HTMLDivElement | null) => void;
  reducedMotion: boolean;
}): ReactElement {
  const { t } = useTranslation();
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/gu, "");
  const dotsId = `topology-dots-${uid}`;
  const arrowId = `topology-arrow-${uid}`;
  const arrowActiveId = `topology-arrow-active-${uid}`;
  const activeId = hoveredId ?? selectedId;
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; viewX: number; viewY: number; moved: boolean } | null>(null);

  const relation = useMemo<Relation | null>(() => {
    if (!activeId) return null;
    const active = layout.nodes.find((node) => node.id === activeId);
    if (!active) return null;
    const relatedNodes = new Set<string>([activeId]);
    const relatedEdges = new Set<string>();
    for (const edge of layout.edges) {
      if (edge.from === activeId) {
        relatedEdges.add(edge.id);
        relatedNodes.add(edge.to);
      }
      if (edge.to === activeId) {
        relatedEdges.add(edge.id);
        relatedNodes.add(edge.from);
      }
    }
    const activeNetworks = new Set(active.container.networks.map((network) => network.name));
    for (const node of layout.nodes) {
      if (node.id === activeId) continue;
      if (node.container.networks.some((network) => activeNetworks.has(network.name))) relatedNodes.add(node.id);
    }
    const relatedBuses = new Set(layout.buses
      .filter((bus) => activeNetworks.has(bus.network) && bus.taps.some((tap) => relatedNodes.has(tap.nodeId)))
      .map((bus) => bus.id));
    const relatedBridges = new Set(layout.bridges
      .filter((bridge) => activeNetworks.has(bridge.network))
      .map((bridge) => bridge.id));
    return { relatedNodes, relatedEdges, relatedBuses, relatedBridges };
  }, [activeId, layout]);

  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>): void => {
    if (event.button !== 0) return;
    const target = event.target as Element | null;
    if (target?.closest("[data-topology-node]")) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      viewX: view.x,
      viewY: view.y,
      moved: false
    };
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // Synthetic pointer ids have nothing to capture; panning still works.
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>): void => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) drag.moved = true;
    if (drag.moved) setView((current) => ({ ...current, x: drag.viewX + dx, y: drag.viewY + dy }));
  };

  const handlePointerUp = (event: ReactPointerEvent<SVGSVGElement>): void => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch {
      // Not captured (or synthetic); ignore.
    }
    if (!drag.moved) onSelect(null);
  };

  const renderNode = (node: TopologyNode): ReactElement => {
    const container = node.container;
    const tone = containerTone(container);
    const selected = selectedId === node.id;
    const hovered = hoveredId === node.id;
    const sample = latest.get(node.id);
    const cpu = sample ? formatPercent(sample.cpuPercent) : "—";
    const state = stateShort(container, t);
    const dim = relation !== null && !relation.relatedNodes.has(node.id);
    return (
      <g
        key={node.id}
        data-topology-node={node.id}
        transform={`translate(${node.x.toFixed(1)} ${node.y.toFixed(1)})`}
        role="button"
        tabIndex={0}
        aria-label={t("topology.node.aria", { name: container.name, state, cpu })}
        aria-pressed={selected}
        opacity={dim ? 0.18 : 1}
        className="cursor-pointer outline-none transition-opacity duration-150 focus-visible:[&>rect]:stroke-foreground/60"
        onPointerDown={(event) => event.stopPropagation()}
        onPointerEnter={() => onHover(node.id)}
        onPointerLeave={() => onHover(null)}
        onFocus={() => onHover(node.id)}
        onBlur={() => onHover(null)}
        onClick={(event) => {
          event.stopPropagation();
          onSelect(node.id);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onSelect(node.id);
          }
        }}
      >
        <title>{`${container.name} · ${state} · CPU ${cpu}`}</title>
        <rect
          width={node.width}
          height={node.height}
          rx={10}
          className={`fill-card transition-[stroke] duration-150 ${nodeStroke(tone, selected, hovered)}`}
          strokeWidth={selected ? 1.5 : 1}
          vectorEffect="non-scaling-stroke"
        />
        <circle cx={16} cy={20} r={3.5} className={`${TONE_DOT[tone]} ${tone === "danger" || tone === "busy" ? "motion-safe:animate-pulse" : ""}`} />
        <text x={26} y={24} className="fill-foreground text-[11px] font-medium">
          {shortName(container.name)}
        </text>
        <text x={14} y={44} className="fill-muted-foreground text-[10px]">
          {state.length > 16 ? `${state.slice(0, 15)}…` : state}
        </text>
        <text x={node.width - 14} y={44} textAnchor="end" className="fill-foreground/75 font-mono text-[10.5px] tabular-nums">
          {cpu}
        </text>
      </g>
    );
  };

  return (
    <div ref={viewportRef} data-testid="topology-canvas" className="relative h-full w-full overflow-hidden bg-background">
      <style>{FLOW_STYLE}</style>
      <svg
        className="h-full w-full touch-none select-none outline-none"
        role="group"
        aria-label={t("topology.canvas.label")}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={(event) => {
          if (event.key === "Escape") onSelect(null);
        }}
      >
        <defs>
          <pattern id={dotsId} width="22" height="22" patternUnits="userSpaceOnUse">
            <circle cx="1.2" cy="1.2" r="1" className="fill-foreground/[0.07]" />
          </pattern>
          <marker id={arrowId} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
            <path d="M0 0.8 L7.2 4 L0 7.2 Z" className="fill-foreground/35" />
          </marker>
          <marker id={arrowActiveId} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
            <path d="M0 0.8 L7.2 4 L0 7.2 Z" className="fill-foreground/80" />
          </marker>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${dotsId})`} />
        <g transform={`translate(${view.x.toFixed(2)} ${view.y.toFixed(2)}) scale(${view.k.toFixed(4)})`}>
          {layout.groups.map((group) => {
            const dim = relation !== null && !group.nodeIds.some((id) => relation.relatedNodes.has(id));
            const label = group.project ?? t("topology.focus.standalone");
            return (
              <g key={group.id} opacity={dim ? 0.55 : 1} className="transition-opacity duration-150">
                <rect
                  x={group.x}
                  y={group.y}
                  width={group.width}
                  height={group.height}
                  rx={14}
                  className="fill-foreground/[0.025] stroke-foreground/[0.07]"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
                <text x={group.x + 16} y={group.y + 21} className="text-[10.5px] font-medium">
                  <tspan className="fill-muted-foreground">{label}</tspan>
                  <tspan dx={6} className="fill-muted-foreground/50 font-mono tabular-nums">{group.nodeIds.length}</tspan>
                </text>
              </g>
            );
          })}

          {layout.edges.map((edge) => {
            const related = relation?.relatedEdges.has(edge.id) ?? false;
            const dim = relation !== null && !related;
            const depends = edge.kind === "depends";
            return (
              <path
                key={edge.id}
                d={edge.path}
                fill="none"
                opacity={dim ? 0.08 : 1}
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
                strokeDasharray={depends ? undefined : "6 4"}
                markerEnd={depends ? `url(#${related ? arrowActiveId : arrowId})` : undefined}
                className={`transition-opacity duration-150 ${related ? "stroke-foreground/65" : "stroke-foreground/25"}`}
              />
            );
          })}

          {layout.bridges.map((bridge) => {
            const related = relation?.relatedBridges.has(bridge.id) ?? false;
            const dim = relation !== null && !related;
            return (
              <path
                key={bridge.id}
                d={bridge.path}
                fill="none"
                opacity={dim ? 0.08 : 1}
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
                strokeDasharray="2 5"
                className={`transition-opacity duration-150 ${related ? "stroke-foreground/55" : "stroke-foreground/20"}`}
              />
            );
          })}

          {layout.buses.map((bus) => {
            const related = relation?.relatedBuses.has(bus.id) ?? false;
            const dim = relation !== null && !related;
            const stroke = related ? "stroke-foreground/55" : "stroke-foreground/20";
            const anyTraffic = !reducedMotion && bus.taps.some((tap) => hasTraffic(trafficRates, tap.nodeId));
            return (
              <g key={bus.id} opacity={dim ? 0.12 : 1} className="transition-opacity duration-150">
                <line
                  x1={bus.x1}
                  y1={bus.y}
                  x2={bus.x2}
                  y2={bus.y}
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                  strokeDasharray={anyTraffic ? "3 7" : undefined}
                  className={`${stroke} ${anyTraffic ? "dc-topology-flow" : ""}`}
                />
                <text x={bus.labelX} y={bus.y + 3.5} className="fill-muted-foreground/80 font-mono text-[9.5px]">
                  {bus.label}
                </text>
                {bus.lanes.map((lane, index) => (
                  <line
                    key={`lane-${index}`}
                    x1={lane.x}
                    y1={lane.yTop}
                    x2={lane.x}
                    y2={lane.yBottom}
                    strokeWidth={1}
                    vectorEffect="non-scaling-stroke"
                    className={stroke}
                  />
                ))}
                {bus.taps.map((tap) => {
                  const traffic = !reducedMotion && hasTraffic(trafficRates, tap.nodeId);
                  return (
                    <g key={tap.nodeId}>
                      <line
                        x1={tap.fromX}
                        y1={tap.y}
                        x2={tap.toX}
                        y2={tap.y}
                        strokeWidth={1}
                        vectorEffect="non-scaling-stroke"
                        strokeDasharray={traffic ? "2 6" : undefined}
                        className={`${traffic ? "stroke-foreground/45" : stroke} ${traffic ? "dc-topology-flow" : ""}`}
                      />
                      <circle cx={tap.toX} cy={tap.y} r={1.8} className={related ? "fill-foreground/60" : "fill-foreground/35"} />
                    </g>
                  );
                })}
              </g>
            );
          })}

          {layout.ports.map((port) => {
            const dim = relation !== null && port.containerId !== activeId;
            const own = port.containerId === activeId;
            return (
              <g key={port.id} opacity={dim ? 0.15 : 1} className="transition-opacity duration-150">
                <title>{t("topology.port.aria", { host: port.hostPort, container: port.containerPort })}</title>
                <path
                  d={port.path}
                  fill="none"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                  markerEnd={`url(#${own ? arrowActiveId : arrowId})`}
                  className={own ? "stroke-foreground/65" : "stroke-foreground/25"}
                />
                <rect
                  x={port.x}
                  y={port.y}
                  width={port.width}
                  height={port.height}
                  rx={6}
                  className="fill-background stroke-foreground/15"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
                <text x={port.x + port.width / 2} y={port.y + 14.5} textAnchor="middle" className="fill-foreground/80 font-mono text-[10px]">
                  :{port.hostPort} → {port.containerPort}
                </text>
              </g>
            );
          })}

          {layout.nodes.map(renderNode)}
        </g>
      </svg>
    </div>
  );
}
