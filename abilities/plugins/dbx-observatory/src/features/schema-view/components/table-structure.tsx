import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type { TableDetail } from "../../../../service/src/contract";

export function TableStructure({ table }: { table: TableDetail }): ReactElement {
  const { t } = useTranslation();
  return (
    <section aria-label={table.name} className="rounded-xl bg-foreground/[0.04] p-3">
      <h4 className="flex items-baseline gap-2 px-1 pb-2">
        <span className="font-mono text-[12.5px] font-semibold">{table.name}</span>
        <span className="min-w-0 truncate text-[11px] text-muted-foreground">{table.comment ?? t("schema.columns", { count: table.columns.length })}</span>
      </h4>
      <ul className="max-h-80 overflow-auto font-mono text-[12px]">
        {table.columns.map((column) => (
          <li key={column.name} className="flex items-center gap-2 rounded-md px-1 py-1 hover:bg-foreground/[0.04]">
            <span
              title={column.primaryKey ? t("schema.primaryKey") : undefined}
              className={`size-3.5 shrink-0 ${column.primaryKey ? "icon-[solar--key-bold] text-amber-500" : ""}`}
            />
            <span className="min-w-0 flex-1 truncate" title={column.comment ?? column.name}>
              {column.name}
              {column.comment ? <span className="text-muted-foreground"> {column.comment}</span> : null}
            </span>
            {column.defaultValue ? (
              <span className="max-w-40 truncate text-[11px] text-muted-foreground" title={column.defaultValue}>= {column.defaultValue}</span>
            ) : null}
            <span className="shrink-0 text-violet-600 dark:text-violet-400">{column.type}</span>
            <span className="w-14 shrink-0 text-right text-[10.5px] text-muted-foreground/70">{column.nullable ? "NULL" : "NOT NULL"}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
