import { horizontalListSortingStrategy, SortableContext } from "@dnd-kit/sortable";
import { useTranslation } from "@vetta-org/plugin-sdk";
import { useRef, useState, type ReactElement } from "react";
import type { ResultColumn } from "../../../../service/src/contract";
import { cellText, isMeasure, toNumber, type ColumnKind } from "../services/cell-values";
import { nextSort, type SortState } from "../services/table-model";
import { ColumnHeader } from "./column-header";
import { ResultCell } from "./result-cell";

interface ResultGridProps {
  columns: readonly ResultColumn[];
  kinds: readonly ColumnKind[];
  rows: readonly unknown[][];
  /** Row indexes to show, in order. */
  visible: readonly number[];
  /** Column indexes to show, in order. */
  order: readonly number[];
  widths: Readonly<Record<number, number>>;
  sort: SortState | null;
  expanded: boolean;
  selected: number | null;
  onSort: (sort: SortState | null) => void;
  onResize: (column: number, width: number) => void;
  onSelect: (row: number | null) => void;
}

const ROW_HEIGHT = 32;
const OVERSCAN = 8;
const INDEX_WIDTH = 52;

function defaultWidth(column: ResultColumn, rows: readonly unknown[][], index: number): number {
  const longest = rows.slice(0, 60).reduce((max, row) => Math.max(max, cellText(row[index]).length), column.name.length + 2);
  return Math.min(280, Math.max(80, Math.round(longest * 7.4 + 26)));
}

/** Only rows near the viewport are in the DOM, so 1,000 rows scroll smoothly inside a conversation. */
export function ResultGrid(props: ResultGridProps): ReactElement {
  const { columns, kinds, rows, visible, order, widths, sort, expanded, selected, onSort, onResize, onSelect } = props;
  const { t } = useTranslation();
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const height = Math.min(visible.length * ROW_HEIGHT + 34, expanded ? 720 : 340);
  const first = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const last = Math.min(visible.length, Math.ceil((scrollTop + height) / ROW_HEIGHT) + OVERSCAN);
  const widthOf = (index: number): number => widths[index] ?? defaultWidth(columns[index]!, rows, index);
  const maxOf = new Map(
    order
      .filter((index) => isMeasure(columns[index]!, kinds[index]!))
      .map((index) => [index, rows.reduce((max, row) => Math.max(max, Math.abs(toNumber(row[index]) ?? 0)), 0)]),
  );
  const totalWidth = INDEX_WIDTH + order.reduce((sum, index) => sum + widthOf(index), 0);

  return (
    <div
      ref={scroller}
      role="table"
      aria-label={t("tab.table")}
      aria-rowcount={visible.length}
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      style={{ height }}
      className="overflow-auto overscroll-x-contain [scrollbar-width:thin] font-mono text-[12px]"
    >
      <div style={{ width: totalWidth, minWidth: "100%" }}>
        <div role="row" className="sticky top-0 z-10 flex h-[34px] bg-card">
          <span role="columnheader" style={{ width: INDEX_WIDTH }} className="flex shrink-0 items-center justify-end px-3 text-[11px] text-muted-foreground/60">
            #
          </span>
          <SortableContext items={order.map((index) => `column:${index}`)} strategy={horizontalListSortingStrategy}>
            {order.map((index) => (
              <ColumnHeader
                key={index}
                id={index}
                column={columns[index]!}
                width={widthOf(index)}
                numeric={kinds[index] === "number"}
                sort={sort}
                onSort={() => {
                  onSort(nextSort(sort, index));
                  if (scroller.current) scroller.current.scrollTop = 0;
                }}
                onResize={(width) => onResize(index, width)}
              />
            ))}
          </SortableContext>
        </div>
        <div style={{ height: visible.length * ROW_HEIGHT }} className="relative">
          {visible.slice(first, last).map((row, offset) => (
            <div
              key={row}
              role="row"
              tabIndex={0}
              aria-selected={selected === row}
              onClick={() => onSelect(selected === row ? null : row)}
              onKeyDown={(event) => {
                if (event.key === "Enter") onSelect(selected === row ? null : row);
              }}
              style={{ height: ROW_HEIGHT, transform: `translateY(${(first + offset) * ROW_HEIGHT}px)` }}
              className={`absolute inset-x-0 top-0 flex cursor-pointer outline-none focus-visible:bg-foreground/[0.08] ${
                selected === row ? "bg-primary/12" : (first + offset) % 2 === 0 ? "bg-foreground/[0.02] hover:bg-foreground/[0.06]" : "hover:bg-foreground/[0.06]"
              }`}
            >
              <span role="cell" style={{ width: INDEX_WIDTH }} className="flex shrink-0 items-center justify-end px-3 text-[11px] tabular-nums text-muted-foreground/50">
                {row + 1}
              </span>
              {order.map((index) => (
                <ResultCell key={index} value={rows[row]![index]} kind={kinds[index]!} width={widthOf(index)} max={maxOf.get(index) ?? null} />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
