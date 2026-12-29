import { useTranslation } from "@vetta-org/plugin-sdk";
import { type ReactElement, useMemo, useState } from "react";
import type { ConsoleDeck, WorkspaceParams } from "../../../console-deck";
import { findContainer } from "../../../domain/docker-store";
import { EmptyState } from "../../../shared/components/empty-state";
import { useObservable } from "../../../shared/state/observable";
import { latestSamples } from "../../overview/services/system-metrics";
import { useCanvasViewport } from "../hooks/use-canvas-viewport";
import { usePrefersReducedMotion } from "../hooks/use-prefers-reduced-motion";
import { ALL_PROJECTS, layoutTopology, projectOptions, visibleContainers } from "../services/topology-layout";
import { networkTrafficRates } from "../services/topology-traffic";
import { TopologyCanvas } from "./topology-canvas";
import { TopologySidePanel } from "./topology-side-panel";
import { TopologyToolbar } from "./topology-toolbar";

export function TopologyPage({ deck, params }: { deck: ConsoleDeck; params: WorkspaceParams }): ReactElement {
  const { t } = useTranslation();
  const snapshot = useObservable(deck.store.state);
  const [showAll, setShowAll] = useState(false);
  const [focus, setFocus] = useState<string>(ALL_PROJECTS);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const reducedMotion = usePrefersReducedMotion();

  const containers = snapshot.containers;
  const projects = useMemo(() => projectOptions(containers), [containers]);
  const visible = useMemo(() => visibleContainers(containers, { showAll, project: focus }), [containers, showAll, focus]);
  const layout = useMemo(() => layoutTopology(visible), [visible]);
  const bounds = useMemo(() => ({ width: layout.width, height: layout.height }), [layout]);
  const resetKey = `${showAll ? "all" : "active"}|${focus}`;
  const viewport = useCanvasViewport(bounds, resetKey);
  const latest = useMemo(() => latestSamples(snapshot.stats), [snapshot.stats]);
  const trafficRates = useMemo(() => networkTrafficRates(snapshot.stats), [snapshot.stats]);
  const selected = params.container ? findContainer(containers, params.container) : null;

  if (snapshot.status === "loading") {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-[12px] text-muted-foreground">
        <span aria-hidden="true" className="icon-[solar--server-2-linear] size-5 opacity-50 motion-safe:animate-pulse" />
        {t("topology.loading")}
      </div>
    );
  }

  const select = (id: string | null): void => {
    if (!id) {
      deck.open({ tab: "topology" });
      return;
    }
    const node = layout.nodes.find((candidate) => candidate.id === id);
    if (node) deck.open({ tab: "topology", container: node.container.name });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <TopologyToolbar
        showAll={showAll}
        onShowAllChange={setShowAll}
        focus={focus}
        onFocusChange={setFocus}
        projects={projects}
        visibleCount={layout.nodes.length}
        totalCount={containers.length}
        onZoomIn={() => viewport.zoomBy(1.25)}
        onZoomOut={() => viewport.zoomBy(0.8)}
        onFit={viewport.fit}
      />
      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          <TopologyCanvas
            layout={layout}
            latest={latest}
            trafficRates={trafficRates}
            selectedId={selected?.id ?? null}
            hoveredId={hoveredId}
            onHover={setHoveredId}
            onSelect={select}
            view={viewport.view}
            setView={viewport.setView}
            viewportRef={viewport.ref}
            reducedMotion={reducedMotion}
          />
          {layout.nodes.length === 0 ? (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <EmptyState icon="icon-[solar--server-2-linear]" title={t("topology.empty.title")} detail={t("topology.empty.detail")} />
            </div>
          ) : null}
        </div>
        <TopologySidePanel
          deck={deck}
          selected={selected}
          sample={selected ? latest.get(selected.id) ?? null : null}
          engine={snapshot.engine}
          layout={layout}
          onClear={() => deck.open({ tab: "topology" })}
        />
      </div>
    </div>
  );
}
