import { useTranslation, type PluginToolCallSlotProps } from "@vetta-org/plugin-sdk";
import { useEffect, useSyncExternalStore, type ReactElement } from "react";
import { isFailure, parsePayload, type ExecutePayload } from "../../../domain/tool-payload";
import { FailureNote } from "../../../shared/components/failure-note";
import { SqlEditor } from "../../../shared/components/sql-editor";
import { ToolCard } from "../../../shared/components/tool-card";
import type { CardDeps } from "../../../shared/state/card-deps";
import { PendingWrite } from "./pending-write";
import { StatementList } from "./statement-list";

interface ExecuteCardProps extends PluginToolCallSlotProps {
  deps: CardDeps;
  onNotify: (key: string) => void;
}

/** Replaces the plain tool line for `dbx_execute`: the question first, then what happened. */
export function ExecuteCard({ toolCall, deps, onNotify }: ExecuteCardProps): ReactElement {
  const { t } = useTranslation();
  const { toolCallId, status } = toolCall;
  const { gate } = deps;
  const entry = useSyncExternalStore(gate.subscribe, () => gate.get(toolCallId));
  const pending = status === "pending";
  // The user stopped the turn while the card was waiting: the question no longer stands.
  useEffect(() => {
    if (!pending) gate.decide(toolCallId, { kind: "cancelled" });
  }, [gate, pending, toolCallId]);

  const title = t("tool.execute.label");
  const askedSql = typeof toolCall.args.sql === "string" ? toolCall.args.sql : "";
  if (pending && entry) return <PendingWrite entry={entry} onDecide={(decision) => gate.decide(toolCallId, decision)} />;
  if (pending) return <ToolCard title={title} busy meta={t("write.preparing")} />;

  const payload = parsePayload<ExecutePayload>(toolCall.result);
  if (!payload || isFailure(payload)) {
    const error = payload?.error ?? { code: "write_outcome_unknown" as const, message: toolCall.result ?? "" };
    // Stopping the turn does not stop SQL that was already sent, so this must not claim that nothing ran.
    const quiet = error.code === "rejected_by_user" ? t("failure.rejected_by_user") : !payload && status === "cancelled" ? t("write.stopped") : null;
    return (
      <ToolCard title={title}>
        {askedSql ? <div className="px-3 pb-3"><SqlEditor readOnly label="SQL" value={askedSql} dbType="" /></div> : null}
        {quiet ? <p className="px-4 pb-4 text-[12.5px] text-muted-foreground">{quiet}</p> : <FailureNote error={error} />}
      </ToolCard>
    );
  }
  const failed = payload.statements.some((statement) => statement.error !== null);
  return (
    <ToolCard title={title} connection={payload.connection} database={payload.database} meta={payload.editedByUser ? t("write.edited") : null}>
      <div className="px-3 pb-2">
        <SqlEditor readOnly label={t("write.sql")} value={payload.executedSql} dbType={payload.connection.type} />
      </div>
      <StatementList callId={toolCallId} statements={payload.statements} deps={deps} onNotify={onNotify} />
      {failed && payload.statements.length > 1 ? <p className="px-4 pb-4 text-[12px] text-muted-foreground">{t("write.partial")}</p> : null}
    </ToolCard>
  );
}
