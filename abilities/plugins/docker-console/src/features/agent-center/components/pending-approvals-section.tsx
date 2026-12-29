import { useTranslation } from "@vetta-org/plugin-sdk";
import { type ReactElement } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { OperationRecord } from "../../../domain/operation-gate";
import { SectionHeading } from "../../../shared/components/section-heading";
import { StatusDot } from "../../../shared/components/status-dot";
import { ApprovalPanel } from "../../approvals/components/approval-panel";

export function PendingApprovalsSection({ deck, operations, selectedOperationId }: {
  deck: ConsoleDeck;
  operations: readonly OperationRecord[];
  selectedOperationId?: string;
}): ReactElement {
  const { t } = useTranslation();
  const waiting = operations.filter((operation) => operation.status === "waiting");
  const requested = selectedOperationId ? operations.find((operation) => operation.id === selectedOperationId) : undefined;
  const selected = requested ?? waiting[0];
  const actorLabel = (record: OperationRecord): string => t(`agent.actor.${record.actor.kind}`);

  return (
    <section>
      <SectionHeading title={t("agent.pending.title")} count={waiting.length} />
      {waiting.length === 0 && !requested ? (
        <p className="pt-3 text-[12px] text-muted-foreground">{t("agent.pending.empty")}</p>
      ) : (
        <div className="flex flex-col gap-3 pt-3">
          {waiting.length > 1 ? (
            <ul className="flex flex-col gap-0.5">
              {waiting.map((record) => {
                const active = selected?.id === record.id;
                return (
                  <li key={record.id}>
                    <button
                      type="button"
                      onClick={() => deck.open({ tab: "agent", operation: record.id, section: "pending" })}
                      aria-current={active ? "true" : undefined}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring ${active ? "bg-secondary" : ""}`}
                    >
                      <StatusDot tone="warn" />
                      <code className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-foreground/85">{record.command}</code>
                      <span className="shrink-0 text-[11px] text-muted-foreground">{actorLabel(record)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {selected ? <ApprovalPanel deck={deck} operationId={selected.id} /> : null}
        </div>
      )}
    </section>
  );
}
