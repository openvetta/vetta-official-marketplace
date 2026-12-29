import { useCallback, useEffect, useRef, useState } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { EnvironmentVariable } from "../../../domain/docker-types";

export interface ContainerEnvironment {
  status: "idle" | "loading" | "ready" | "failed";
  variables: EnvironmentVariable[];
  error: string | null;
  load: () => void;
}

/** Environment is read only when asked: it can hold secrets and is not part of the container list. */
export function useContainerEnvironment(deck: ConsoleDeck, containerId: string): ContainerEnvironment {
  const [state, setState] = useState<{ status: "idle" | "loading" | "ready" | "failed"; variables: EnvironmentVariable[]; error: string | null }>({
    status: "idle",
    variables: [],
    error: null
  });
  const requestRef = useRef(0);

  useEffect(() => {
    requestRef.current += 1;
    setState({ status: "idle", variables: [], error: null });
  }, [containerId]);

  const load = useCallback(() => {
    const request = ++requestRef.current;
    setState((current) => ({ ...current, status: "loading", error: null }));
    void deck.client.environment(containerId).then((variables) => {
      if (request !== requestRef.current) return;
      setState({ status: "ready", variables, error: null });
    }, (caught: unknown) => {
      if (request !== requestRef.current) return;
      setState({ status: "failed", variables: [], error: caught instanceof Error ? caught.message : String(caught) });
    });
  }, [deck, containerId]);

  return { ...state, load };
}
