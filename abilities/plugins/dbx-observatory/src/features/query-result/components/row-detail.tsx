import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import type { ReactElement } from "react";
import type { ResultColumn } from "../../../../service/src/contract";
import { prettyValue } from "../services/cell-values";

interface RowDetailProps {
  columns: readonly ResultColumn[];
  row: readonly unknown[];
  number: number;
  onQuote: () => void;
  onCopy: () => void;
  onClose: () => void;
}

export function RowDetail({ columns, row, number, onQuote, onCopy, onClose }: RowDetailProps): ReactElement {
  const { t } = useTranslation();
  return (
    <section aria-label={t("row.title", { number })} className="mx-3 mb-3 rounded-xl bg-foreground/[0.04] p-3">
      <div className="flex items-center gap-1">
        <h4 className="flex-1 px-1 text-[12px] font-medium">{t("row.title", { number })}</h4>
        <Button type="button" variant="ghost" size="xs" onClick={onQuote}>{t("row.quote")}</Button>
        <Button type="button" variant="ghost" size="xs" onClick={onCopy}>{t("row.copy")}</Button>
        <Button type="button" variant="ghost" size="icon-xs" aria-label={t("common.close")} onClick={onClose}>
          <span aria-hidden="true" className="icon-[solar--close-circle-linear] size-3.5" />
        </Button>
      </div>
      <dl className="mt-2 grid max-h-72 grid-cols-[minmax(6rem,auto)_1fr] gap-x-4 gap-y-1.5 overflow-auto px-1 font-mono text-[12px]">
        {columns.map((column, index) => (
          <div key={index} className="contents">
            <dt className="truncate text-muted-foreground" title={column.type ?? undefined}>{column.name}</dt>
            <dd className="min-w-0 whitespace-pre-wrap break-words">{prettyValue(row[index])}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
