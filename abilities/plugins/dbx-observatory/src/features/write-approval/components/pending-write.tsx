import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import { useState, type ReactElement } from "react";
import type { WriteDecision, WriteEntry } from "../../../domain/approval-gate";
import { assessSql } from "../../../domain/sql-text";
import type { ConnectionLabel } from "../../../domain/tool-payload";
import { SqlEditor } from "../../../shared/components/sql-editor";
import { ToolCard } from "../../../shared/components/tool-card";

/** The question itself: which database, which SQL, what is risky about it. */
export function PendingWrite({ entry, onDecide }: { entry: WriteEntry; onDecide: (decision: WriteDecision) => void }): ReactElement {
  const { t } = useTranslation();
  const { request, phase } = entry;
  const [sql, setSql] = useState(entry.sql);
  const connection: ConnectionLabel = { id: request.connection.id, name: request.connection.name, type: request.connection.dbType };
  const { host, port } = request.connection;
  const waiting = phase === "waiting";
  // Rechecked while editing, so the warning always describes the SQL that would run.
  const risks = assessSql(sql);
  const run = (): void => {
    if (waiting && sql.trim()) onDecide({ kind: "run", sql });
  };
  return (
    <ToolCard
      title={t("tool.execute.label")}
      connection={connection}
      database={request.database}
      tone={waiting ? (risks.length > 0 ? "danger" : "warning") : "normal"}
      busy={!waiting}
      meta={waiting ? (host ? <span className="max-w-56 truncate">{port ? `${host}:${port}` : host}</span> : null) : t("write.running")}
    >
      <div className="px-3 pb-3">
        {request.reason ? <p className="px-1 pb-2.5 text-[13px] leading-relaxed">{request.reason}</p> : null}
        <SqlEditor label={t("write.sql")} value={waiting ? sql : entry.sql} readOnly={!waiting} dbType={connection.type} onChange={setSql} onSubmit={run} />
        {waiting && risks.length > 0 ? (
          <ul className="mt-2.5 space-y-1 px-1 text-[12px] text-destructive">
            {risks.map((risk) => (
              <li key={risk} className="flex items-center gap-1.5">
                <span aria-hidden="true" className="icon-[solar--danger-triangle-bold] size-3.5 shrink-0" />
                {t(`risk.${risk}`)}
              </li>
            ))}
          </ul>
        ) : null}
        {waiting ? (
          <div className="flex items-center gap-2 pt-3">
            <span className="flex-1 px-1 text-[11px] text-muted-foreground">{t("write.hint")}</span>
            <Button type="button" variant="ghost" size="sm" onClick={() => onDecide({ kind: "rejected" })}>{t("write.reject")}</Button>
            <Button type="button" variant={risks.length > 0 ? "destructive" : "primary"} size="sm" disabled={!sql.trim()} onClick={run}>
              {t("write.run")}
            </Button>
          </div>
        ) : null}
      </div>
    </ToolCard>
  );
}
