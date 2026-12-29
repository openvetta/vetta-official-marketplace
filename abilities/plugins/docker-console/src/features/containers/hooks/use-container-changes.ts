import { useCallback, useEffect, useRef, useState } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { FilesystemChange } from "../../../domain/docker-types";

export interface ContainerChanges {
  status: "idle" | "loading" | "ready" | "failed";
  changes: FilesystemChange[];
  error: string | null;
  load: () => void;
}

/** `docker diff` walks the whole writable layer and can take seconds, so it only runs on request. */
export function useContainerChanges(deck: ConsoleDeck, containerId: string): ContainerChanges {
  const [state, setState] = useState<{ status: "idle" | "loading" | "ready" | "failed"; changes: FilesystemChange[]; error: string | null }>({
    status: "idle",
    changes: [],
    error: null
  });
  const requestRef = useRef(0);

  useEffect(() => {
    requestRef.current += 1;
    setState({ status: "idle", changes: [], error: null });
  }, [containerId]);

  const load = useCallback(() => {
    const request = ++requestRef.current;
    setState((current) => ({ ...current, status: "loading", error: null }));
    void deck.client.changes(containerId).then((changes) => {
      if (request !== requestRef.current) return;
      setState({ status: "ready", changes, error: null });
    }, (caught: unknown) => {
      if (request !== requestRef.current) return;
      setState({ status: "failed", changes: [], error: caught instanceof Error ? caught.message : String(caught) });
    });
  }, [deck, containerId]);

  return { ...state, load };
}
