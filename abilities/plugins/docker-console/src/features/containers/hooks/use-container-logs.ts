import { useCallback, useEffect, useRef, useState } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { LogLine } from "../../../domain/docker-types";
import { MAX_LOG_LINES, appendLogLines } from "../services/log-lines";

export const LOG_POLL_MS = 1_000;

export interface ContainerLogs {
  lines: LogLine[];
  paused: boolean;
  setPaused: (paused: boolean) => void;
  status: "loading" | "ready" | "failed";
  error: string | null;
  retry: () => void;
}

/**
 * Follows a container's logs by polling with `since`. The polled line at `since` comes back again
 * and is dropped by `appendLogLines`; paused stops polling and resumes where it left off.
 */
export function useContainerLogs(deck: ConsoleDeck, containerId: string): ContainerLogs {
  const [lines, setLines] = useState<LogLine[]>([]);
  const [paused, setPausedState] = useState(false);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const linesRef = useRef<LogLine[]>([]);
  const pausedRef = useRef(false);

  const setPaused = useCallback((next: boolean) => {
    pausedRef.current = next;
    setPausedState(next);
  }, []);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastTimestamp: string | null = null;
    linesRef.current = [];
    pausedRef.current = false;
    setLines([]);
    setPausedState(false);
    setStatus("loading");
    setError(null);

    const tick = async (): Promise<void> => {
      if (cancelled) return;
      if (!pausedRef.current) {
        try {
          const fetched = await deck.client.logs(containerId, lastTimestamp ? { since: lastTimestamp, tail: 500 } : { tail: 400 });
          if (cancelled) return;
          if (fetched.length) {
            const merged = lastTimestamp ? appendLogLines(linesRef.current, fetched) : fetched.slice(-MAX_LOG_LINES);
            linesRef.current = merged;
            setLines(merged);
            lastTimestamp = merged.at(-1)?.timestamp ?? lastTimestamp;
          }
          setStatus("ready");
          setError(null);
        } catch (caught) {
          if (cancelled) return;
          setStatus((current) => (current === "ready" ? "ready" : "failed"));
          setError(caught instanceof Error ? caught.message : String(caught));
        }
      }
      if (!cancelled) timer = setTimeout(() => void tick(), LOG_POLL_MS);
    };
    void tick();

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [deck, containerId, attempt]);

  return { lines, paused, setPaused, status, error, retry };
}
