import type { PluginActivityTabMeta } from "@vetta-org/plugin-sdk";
import { useMemo, useSyncExternalStore } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import { containerTone } from "../../../shared/state/container-tone";
import { matchProject } from "../services/project-match";

/**
 * Offer the tab only in folders that have containers. A React hook: the host calls it on every
 * panel, so it only subscribes to the container list (which keeps its identity across stats ticks).
 */
export function useProjectTab(deck: ConsoleDeck, cwd: string | null): PluginActivityTabMeta | null {
  const containers = useSyncExternalStore(deck.store.state.subscribe, () => deck.store.state.get().containers);
  return useMemo(() => {
    if (!cwd) return null;
    const project = matchProject(cwd, containers);
    if (!project) return null;
    const problems = project.containers.filter((container) => {
      const tone = containerTone(container);
      return tone === "danger" || tone === "warn";
    }).length;
    return problems > 0 ? { badge: problems } : {};
  }, [cwd, containers]);
}
