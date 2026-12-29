import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import { type ReactElement, useState } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { OperationRecord } from "../../../domain/operation-gate";
import { CodeLine } from "../../../shared/components/code-line";
import { ConfirmDialog } from "../../../shared/components/confirm-dialog";
import { EmptyState } from "../../../shared/components/empty-state";
import { SectionHeading } from "../../../shared/components/section-heading";
import { StatusDot } from "../../../shared/components/status-dot";
import { formatRelative } from "../../../shared/formatters/local-time";
import type { Tone } from "../../../shared/state/container-tone";

const toneFor = (record: OperationRecord): Tone => {
  switch (record.status) {
    case "waiting": return "warn";
    case "running": return "busy";
    case "succeeded": return "ok";
    case "failed": return "danger";
    default: return "off";
  }
};

export function OperationHistory({ deck, records }: { deck: ConsoleDeck; records: readonly OperationRecord[] }): ReactElement {
  const { t, locale } = useTranslation();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [clearOpen, setClearOpen] = useState(false);

  const toggle = (id: string): void => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <section>
      <SectionHeading title={t("agent.records.title")} count={records.length}>
        {records.length > 0 ? (
          <Button variant="ghost" size="xs" onClick={() => setClearOpen(true)}>
            <span aria-hidden="true" className="icon-[solar--trash-bin-minimalistic-linear] size-3" />
            {t("agent.records.clear")}
          </Button>
        ) : null}
      </SectionHeading>
      {records.length === 0 ? (
        <EmptyState icon="icon-[solar--history-linear]" title={t("agent.records.emptyTitle")} detail={t("agent.records.emptyDetail")} />
      ) : (
        <ul className="flex flex-col gap-0.5 pt-2">
          {records.map((record) => {
            const open = expanded.has(record.id);
            const actor = t(`agent.actor.${record.actor.kind}`);
            return (
              <li key={record.id}>
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => toggle(record.id)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <StatusDot tone={toneFor(record)} label={t(`agent.opStatus.${record.status}`)} />
                  <code className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-foreground/85">{record.command}</code>
                  <span className="shrink-0 text-[11px] text-muted-foreground">{actor}</span>
                  <span className="w-32 shrink-0 text-right text-[11px] text-muted-foreground">{t(`agent.opStatus.${record.status}`)}</span>
                  <span className="w-20 shrink-0 text-right font-mono text-[11px] tabular-nums text-muted-foreground">{formatRelative(record.requestedAt, locale)}</span>
                  <span aria-hidden="true" className={`size-3.5 shrink-0 text-muted-foreground ${open ? "icon-[solar--alt-arrow-down-linear]" : "icon-[solar--alt-arrow-right-linear]"}`} />
                </button>
                {open ? (
                  <div className="ml-4 flex flex-col gap-2 border-l border-foreground/[0.08] pt-1.5 pb-3 pl-3">
                    {record.reason ? (
                      <div className="flex flex-col gap-0.5">
                        <span className="text-[11px] text-muted-foreground">{t("agent.records.reason")}</span>
                        <span className="text-[12px] leading-relaxed text-foreground/85">{record.reason}</span>
                      </div>
                    ) : null}
                    <div className="flex flex-col gap-1">
                      <span className="text-[11px] text-muted-foreground">{t("agent.records.command")}</span>
                      <CodeLine text={record.command} />
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="text-[11px] text-muted-foreground">{t("agent.records.output")}</span>
                      {record.output ? (
                        <pre className="max-h-56 overflow-auto rounded-lg bg-foreground/[0.04] px-2.5 py-2 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-foreground/80 [overflow-wrap:anywhere]">{record.output}</pre>
                      ) : (
                        <span className="text-[12px] text-muted-foreground">{t("agent.records.noOutput")}</span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                      {record.approvedBy ? <span>{t(`agent.opApproved.${record.approvedBy}`)}</span> : null}
                      {record.refusal ? <span className="text-amber-600 dark:text-amber-400">{t(`agent.opRefusal.${record.refusal}`)}</span> : null}
                      {record.status === "waiting" ? (
                        <Button variant="ghost" size="xs" onClick={() => deck.open({ tab: "agent", operation: record.id, section: "pending" })}>
                          {t("agent.records.viewApproval")}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog
        open={clearOpen}
        title={t("agent.records.clearTitle")}
        description={t("agent.records.clearBody")}
        confirmLabel={t("agent.records.clearConfirm")}
        onConfirm={() => deck.gate.clearHistory()}
        onClose={() => setClearOpen(false)}
      />
    </section>
  );
}
