import { useCallback, useRef, useState } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { DockerOperation } from "../../../domain/docker-operations";
import { parseReclaimedSpace } from "../services/cleanup-plan";

export interface ResourceActionRequest {
  /** Identifies the button that should show progress. */
  key: string;
  operation: DockerOperation;
  successMessage: (reclaimedBytes: number | null) => string;
}

/** Runs one user-approved change at a time, reports the result, then reloads the usage report. */
export function useResourceActions(deck: ConsoleDeck): { pendingKey: string | null; run: (request: ResourceActionRequest) => Promise<void> } {
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const running = useRef(false);

  const run = useCallback(async (request: ResourceActionRequest): Promise<void> => {
    if (running.current) return;
    running.current = true;
    setPendingKey(request.key);
    try {
      const record = deck.gate.submit(request.operation, { kind: "user" });
      const settled = await deck.gate.settled(record.id);
      if (settled.status !== "succeeded") {
        deck.ctx.ui.notify({
          message: deck.t("resources.action.failed"),
          error: new Error(settled.output || settled.status)
        });
        return;
      }
      const reclaimed = parseReclaimedSpace(settled.output);
      deck.ctx.ui.notify({ message: request.successMessage(reclaimed), variant: "success", durationMs: 5_000 });
      void deck.store.loadResources();
    } catch (error) {
      deck.ctx.ui.notify({ message: deck.t("resources.action.failed"), error });
    } finally {
      running.current = false;
      setPendingKey(null);
    }
  }, [deck]);

  return { pendingKey, run };
}
