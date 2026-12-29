import { useTranslation } from "@vetta-org/plugin-sdk";
import { useCallback, useState } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { DockerOperation } from "../../../domain/docker-operations";

export interface OperationRunInfo {
  /** Key whose pending state this run occupies, e.g. a container name or a project key. */
  key: string;
  /** Short action id such as `restart`; shown as pending on the matching button. */
  action: string;
  /** Localized action name for the failure notice. */
  label: string;
  /** Container or project name for the failure notice. */
  target: string;
}

export interface ContainerOperations {
  /** Pending action id by key while an operation is in flight. */
  pending: Record<string, string>;
  /** Submit as the user, wait for it to settle, and report failures as a notification. */
  run: (operation: DockerOperation, info: OperationRunInfo) => Promise<boolean>;
}

export function useContainerOperations(deck: ConsoleDeck): ContainerOperations {
  const { t } = useTranslation();
  const [pending, setPending] = useState<Record<string, string>>({});

  const run = useCallback(async (operation: DockerOperation, info: OperationRunInfo): Promise<boolean> => {
    setPending((current) => ({ ...current, [info.key]: info.action }));
    try {
      const record = deck.gate.submit(operation, { kind: "user" });
      const settled = await deck.gate.settled(record.id);
      if (settled.status !== "succeeded") {
        deck.ctx.ui.notify({
          message: t("containers.error.operationFailed", { action: info.label, target: info.target }),
          error: new Error(settled.output || settled.status)
        });
        return false;
      }
      return true;
    } catch (error) {
      deck.ctx.ui.notify({
        message: t("containers.error.operationFailed", { action: info.label, target: info.target }),
        error
      });
      return false;
    } finally {
      setPending((current) => {
        if (current[info.key] !== info.action) return current;
        const next = { ...current };
        delete next[info.key];
        return next;
      });
    }
  }, [deck, t]);

  return { pending, run };
}
