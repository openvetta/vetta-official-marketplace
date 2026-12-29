import type { ReactElement } from "react";
import { cellText, toNumber, type ColumnKind } from "../services/cell-values";

interface ResultCellProps {
  value: unknown;
  kind: ColumnKind;
  width: number;
  /** Largest absolute value of a measure column; null draws no bar. */
  max: number | null;
}

export function ResultCell({ value, kind, width, max }: ResultCellProps): ReactElement {
  const empty = value === null || value === undefined;
  const share = max ? Math.min(1, Math.abs(toNumber(value) ?? 0) / max) : 0;
  return (
    <div
      role="cell"
      style={{ width }}
      className={`relative flex h-full shrink-0 items-center px-3 ${kind === "number" ? "justify-end tabular-nums" : ""}`}
    >
      {share > 0 ? (
        <span
          aria-hidden="true"
          style={{ width: `${share * 100}%` }}
          className="absolute inset-y-1 right-0 rounded-l-sm bg-gradient-to-l from-primary/20 to-primary/5"
        />
      ) : null}
      {typeof value === "boolean" ? (
        <span aria-hidden="true" className={`mr-1.5 size-1.5 shrink-0 rounded-full ${value ? "bg-emerald-500" : "bg-foreground/25"}`} />
      ) : null}
      <span className={`relative truncate ${empty ? "text-[11px] italic text-muted-foreground/60" : ""}`}>
        {cellText(value).slice(0, 400)}
      </span>
    </div>
  );
}
