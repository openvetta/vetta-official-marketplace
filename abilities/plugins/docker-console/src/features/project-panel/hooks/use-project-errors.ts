import { useEffect, useMemo, useState } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { ContainerSummary } from "../../../domain/docker-types";
import { redactText } from "../../../domain/redaction";

export const PROJECT_ERROR_POLL_MS = 6_000;
const MAX_ERROR_LINES = 12;
const LOG_TAIL = 80;

export interface ProjectErrorLine {
  key: string;
  containerName: string;
  timestamp: string;
  text: string;
}

export interface ProjectErrors {
  status: "loading" | "ready";
  lines: ProjectErrorLine[];
}

/** Recent error lines across a project's containers, refreshed only while the panel is active. */
export function useProjectErrors(deck: ConsoleDeck, containers: readonly ContainerSummary[], active: boolean): ProjectErrors {
  const [lines, setLines] = useState<ProjectErrorLine[]>([]);
  const [status, setStatus] = useState<"loading" | "ready">("loading");
  const idsKey = useMemo(() => containers.map((container) => container.id).join(","), [containers]);
  const namesKey = useMemo(() => containers.map((container) => `${container.id}:${container.name}`).join(","), [containers]);

  useEffect(() => {
    if (!active || !containers.length) {
      setLines([]);
      setStatus("ready");
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const targets = containers;
    const load = async (): Promise<void> => {
      try {
        const results = await Promise.all(targets.map(async (container) => ({
          container,
          logs: await deck.client.logs(container.id, { tail: LOG_TAIL })
        })));
        if (cancelled) return;
        const collected: ProjectErrorLine[] = [];
        for (const { container, logs } of results) {
          for (const line of logs) {
            if (line.level !== "error" && line.stream !== "stderr") continue;
            collected.push({
              key: `${container.name}\u0000${line.timestamp}\u0000${line.text}`,
              containerName: container.name,
              timestamp: line.timestamp,
              text: redactText(line.text)
            });
          }
        }
        collected.sort((left, right) => left.timestamp.localeCompare(right.timestamp));
        const recent = collected.slice(-MAX_ERROR_LINES).reverse();
        setLines(recent);
        setStatus("ready");
      } catch {
        if (!cancelled) setStatus("ready");
      } finally {
        if (!cancelled) timer = setTimeout(() => void load(), PROJECT_ERROR_POLL_MS);
      }
    };
    void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // The names key covers renamed containers; ids key covers membership changes.
  }, [deck, active, idsKey, namesKey]);

  return { status, lines };
}
