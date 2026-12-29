import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type { StatementResult } from "../../../../service/src/contract";
import type { CardDeps } from "../../../shared/state/card-deps";
import { ResultPanel } from "../../query-result/components/result-panel";

interface StatementListProps {
  callId: string;
  statements: readonly StatementResult[];
  deps: CardDeps;
  onNotify: (key: string) => void;
}

/** One line per statement, so a script that stopped halfway shows what already took effect. */
export function StatementList({ callId, statements, deps, onNotify }: StatementListProps): ReactElement {
  const { t } = useTranslation();
  return (
    <ol className="px-3 pb-3">
      {statements.map((statement, index) => (
        <li key={index} className="dbx-row-in" style={{ animationDelay: `${Math.min(index, 8) * 60}ms` }}>
          <p className="flex items-start gap-2.5 px-1 py-1.5 text-[12.5px]">
            <span
              aria-hidden="true"
              className={`mt-0.5 size-4 shrink-0 ${statement.error ? "icon-[solar--close-circle-bold] text-destructive" : "icon-[solar--check-circle-bold] text-emerald-500"}`}
            />
            {statements.length > 1 ? <span className="shrink-0 text-muted-foreground">{t("write.statement", { number: index + 1 })}</span> : null}
            <span className={`min-w-0 flex-1 break-words ${statement.error ? "font-mono text-[12px] text-destructive" : ""}`}>
              {statement.error ??
                (statement.columns.length > 0 ? t("write.returned", { count: statement.rows.length }) : t("write.affected", { count: statement.affectedRows }))}
            </span>
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">{statement.executionMs} ms</span>
          </p>
          {statement.columns.length > 0 ? (
            <div className="-mx-3 pt-1">
              <ResultPanel viewKey={`${callId}:${index}`} result={statement} deps={deps} onNotify={onNotify} />
            </div>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
