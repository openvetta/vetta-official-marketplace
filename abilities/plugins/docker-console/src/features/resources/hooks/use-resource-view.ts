import { useCallback, useEffect, useState } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { ResourceState } from "../../../domain/docker-store";
import type { ContainerSummary } from "../../../domain/docker-types";

export interface ResourceView {
  resources: ResourceState;
  containers: ContainerSummary[];
}

/** Follow only the resource report and container list, so per-second stats ticks do not redraw the page. */
export function useResourceView(deck: ConsoleDeck): ResourceView & { refresh: () => void } {
  const read = (): ResourceView => {
    const snapshot = deck.store.state.get();
    return { resources: snapshot.resources, containers: snapshot.containers };
  };
  const [view, setView] = useState(read);

  useEffect(() => {
    const sync = (): void => {
      setView((previous) => {
        const next = read();
        return previous.resources === next.resources && previous.containers === next.containers ? previous : next;
      });
    };
    sync();
    return deck.store.state.subscribe(sync);
  }, [deck]);

  useEffect(() => {
    const { resources } = deck.store.state.get();
    if (resources.status === "idle" || (resources.status === "failed" && !resources.disk)) void deck.store.loadResources();
  }, [deck]);

  const refresh = useCallback(() => {
    void deck.store.loadResources();
  }, [deck]);

  return { ...view, refresh };
}
