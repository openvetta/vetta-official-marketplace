import { useCallback, useEffect, useRef, useState } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { ProcessRow } from "../../../domain/docker-types";

export interface ContainerProcesses {
  status: "idle" | "loading" | "ready" | "failed";
  rows: ProcessRow[];
  error: string | null;
  reload: () => void;
}

export function useContainerProcesses(deck: ConsoleDeck, containerId: string, enabled: boolean): ContainerProcesses {
  const [state, setState] = useState<{ status: "idle" | "loading" | "ready" | "failed"; rows: ProcessRow[]; error: string | null }>({
    status: "idle",
    rows: [],
    error: null
  });
  const requestRef = useRef(0);

  const load = useCallback(() => {
    const request = ++requestRef.current;
    setState((current) => ({ ...current, status: "loading", error: null }));
    void deck.client.processes(containerId).then((rows) => {
      if (request !== requestRef.current) return;
      setState({ status: "ready", rows, error: null });
    }, (caught: unknown) => {
      if (request !== requestRef.current) return;
      setState({ status: "failed", rows: [], error: caught instanceof Error ? caught.message : String(caught) });
    });
  }, [deck, containerId]);

  useEffect(() => {
    requestRef.current += 1;
    setState({ status: "idle", rows: [], error: null });
    if (enabled) load();
    return () => { requestRef.current += 1; };
  }, [containerId, enabled, load]);

  return { ...state, reload: load };
}
