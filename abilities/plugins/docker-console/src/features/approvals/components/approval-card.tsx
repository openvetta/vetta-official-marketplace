import type { PluginCardProps } from "@vetta-org/plugin-sdk";
import { useActiveConversation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import { useObservable } from "../../../shared/state/observable";
import { ApprovalPanel } from "./approval-panel";

/**
 * Pending cards list every open agent operation of the active conversation, so the card finds the
 * record even though `pendingFor` only saw the tool name. Settled cards carry their own id.
 */
export function ApprovalCard({ deck, descriptor, pending }: PluginCardProps & { deck: ConsoleDeck }): ReactElement | null {
  const records = useObservable(deck.gate.records);
  const active = useActiveConversation();

  if (!pending) {
    const payload = (descriptor.payload ?? {}) as { operationId?: unknown };
    const operationId = typeof payload.operationId === "string" ? payload.operationId : null;
    if (!operationId) return null;
    return (
      <div className="min-w-0 rounded-xl bg-foreground/[0.04] px-3.5 py-3">
        <ApprovalPanel deck={deck} operationId={operationId} />
      </div>
    );
  }

  const sessionId = active.id;
  if (!sessionId) return null;
  const open = records.filter(
    (record) => record.actor.kind === "agent" && record.actor.sessionId === sessionId && (record.status === "waiting" || record.status === "running")
  );
  if (open.length === 0) return null;

  return (
    <div className="min-w-0 rounded-xl bg-foreground/[0.04] px-3.5 py-3">
      <div className="flex flex-col gap-4">
        {open.map((record, index) => (
          <div key={record.id} className={index > 0 ? "border-t border-border/40 pt-4" : undefined}>
            <ApprovalPanel deck={deck} operationId={record.id} />
          </div>
        ))}
      </div>
    </div>
  );
}
