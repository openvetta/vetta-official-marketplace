import { useTranslation, type PluginToolCallSlotProps } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import { useState, type ReactElement } from "react";
import type { ServiceFailure } from "../../../../service/src/contract";
import { toFailure } from "../../../domain/dbx-client";
import { isFailure, parsePayload, type QueryPayload } from "../../../domain/tool-payload";
import { FailureNote } from "../../../shared/components/failure-note";
import { SqlEditor } from "../../../shared/components/sql-editor";
import { ToolCard } from "../../../shared/components/tool-card";
import type { CardDeps } from "../../../shared/state/card-deps";
import { PlanView } from "./plan-view";
import { ResultPanel } from "./result-panel";

interface QueryCardProps extends PluginToolCallSlotProps {
  deps: CardDeps;
  onNotify: (key: string) => void;
}

/** Replaces the plain tool line for `dbx_query`. */
export function QueryCard({ toolCall, deps, onNotify }: QueryCardProps): ReactElement {
  const { t } = useTranslation();
  const { toolCallId, status } = toolCall;
  const askedSql = typeof toolCall.args.sql === "string" ? toolCall.args.sql : "";
  const payload = parsePayload<QueryPayload>(toolCall.result);
  const [, setVersion] = useState(0);
  const [draft, setDraft] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<ServiceFailure | null>(null);
  const title = t("tool.query.label");

  if (status === "pending") {
    return (
      <ToolCard title={title} busy meta={t("query.running")}>
        {askedSql ? <div className="px-3 pb-3"><SqlEditor readOnly label="SQL" value={askedSql} dbType="" /></div> : null}
      </ToolCard>
    );
  }
  if (!payload || isFailure(payload)) {
    const failed = payload?.error ?? { code: status === "cancelled" ? ("cancelled" as const) : ("unknown" as const), message: toolCall.result ?? "" };
    return (
      <ToolCard title={title}>
        {askedSql ? <div className="px-3 pb-3"><SqlEditor readOnly label="SQL" value={askedSql} dbType="" /></div> : null}
        <FailureNote error={failed} />
      </ToolCard>
    );
  }

  const { connection, database } = payload;
  const stored = deps.results.get(toolCallId);
  const result = stored?.result ?? payload.result;
  const sql = stored?.sql ?? askedSql;
  const partial = !stored && payload.result.rows.length < payload.rowCount;
  const request = { connectionId: connection.id, database: typeof toolCall.args.database === "string" ? toolCall.args.database : undefined };

  const run = async (nextSql: string): Promise<void> => {
    if (running || !nextSql.trim()) return;
    setRunning(true);
    setError(null);
    try {
      deps.results.set(toolCallId, nextSql, await deps.api.query({ ...request, sql: nextSql }));
      setDraft(null);
      setVersion((version) => version + 1);
    } catch (cause) {
      setError(toFailure(cause));
    } finally {
      setRunning(false);
    }
  };

  return (
    <ToolCard
      title={title}
      connection={connection}
      database={database}
      busy={running}
      meta={
        <>
          <span>{result.executionMs} ms</span>
          <Button type="button" variant="ghost" size="icon-xs" disabled={running} aria-label={t("query.refresh")} title={t("query.refresh")} onClick={() => void run(sql)}>
            <span aria-hidden="true" className="icon-[solar--refresh-linear] size-3.5" />
          </Button>
        </>
      }
    >
      {error ? <FailureNote error={error} /> : null}
      {partial ? (
        <p className="mx-3 mb-2 rounded-xl bg-foreground/[0.04] px-4 py-2 text-[12px] text-muted-foreground">
          {t("query.partial", { shown: payload.result.rows.length, total: payload.rowCount })}
        </p>
      ) : null}
      <ResultPanel
        viewKey={toolCallId}
        result={result}
        deps={deps}
        onNotify={onNotify}
        extraTabs={{
          plan: <PlanView api={deps.api} request={{ ...request, sql }} />,
          sql: (
            <div className="px-3 pb-3">
              <SqlEditor label={t("query.editSql")} value={draft ?? sql} dbType={connection.type} onChange={setDraft} onSubmit={() => void run(draft ?? sql)} />
              <div className="flex items-center justify-end gap-2 pt-2">
                <span className="flex-1 text-[11px] text-muted-foreground">{t("query.editHint")}</span>
                {draft !== null && draft !== sql ? (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setDraft(null)}>{t("query.reset")}</Button>
                ) : null}
                <Button type="button" variant="primary" size="sm" disabled={running} onClick={() => void run(draft ?? sql)}>{t("query.run")}</Button>
              </div>
            </div>
          ),
        }}
      />
    </ToolCard>
  );
}
