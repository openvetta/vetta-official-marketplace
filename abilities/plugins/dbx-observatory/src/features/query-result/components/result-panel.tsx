import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from "@dnd-kit/core";
import { arrayMove, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { useTranslation } from "@vetta-org/plugin-sdk";
import { useState, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PLUGIN_ID, type StatementResult } from "../../../../service/src/contract";
import type { CardDeps } from "../../../shared/state/card-deps";
import { useTableView, type ResultTab } from "../hooks/use-table-view";
import { columnKind, isMeasure } from "../services/cell-values";
import { suggestChart } from "../services/chart-data";
import { exportRows, rowObject, type ExportFormat } from "../services/export-rows";
import { visibleRows } from "../services/table-model";
import { CHART_ZONE_ID, ChartDropZone } from "./chart-drop-zone";
import { ChartView } from "./chart-view";
import { ResultGrid } from "./result-grid";
import { ResultToolbar } from "./result-toolbar";
import { RowDetail } from "./row-detail";

interface ResultPanelProps {
  /** Identifies the saved layout. */
  viewKey: string;
  result: StatementResult;
  deps: CardDeps;
  /** Extra tabs, shown after the table and chart. */
  extraTabs?: Partial<Record<Extract<ResultTab, "plan" | "sql">, ReactNode>>;
  onNotify: (key: string) => void;
}

/** The chart zone only wins while the pointer is on it; otherwise columns swap with the nearest one. */
const detectCollision: CollisionDetection = (args) => {
  const zone = pointerWithin(args).filter(({ id }) => id === CHART_ZONE_ID);
  if (zone.length > 0) return zone;
  return closestCenter({ ...args, droppableContainers: args.droppableContainers.filter(({ id }) => id !== CHART_ZONE_ID) });
};
const columnOf = (id: unknown): number => Number(String(id).replace("column:", ""));

/** An interactive result: sort, filter, drag columns, chart, inspect rows and export. */
export function ResultPanel({ viewKey, result, deps, extraTabs = {}, onNotify }: ResultPanelProps): ReactElement {
  const { t } = useTranslation();
  const { columns, rows } = result;
  const [view, setView] = useTableView(deps.results, viewKey, columns);
  const [dragging, setDragging] = useState<number | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const sensors = useSensors(
    // A short travel tells dragging a header apart from clicking it to sort.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space"] },
    }),
  );
  const kinds = columns.map((column, index) => columnKind(column, rows, index));
  const measures = columns.flatMap((column, index) => (isMeasure(column, kinds[index]!) ? [index] : []));
  const visible = visibleRows(rows, { filter: view.filter, sort: view.sort, kinds });
  const order = view.order.filter((index) => !view.hidden.includes(index));
  const chart = view.chart ?? suggestChart(kinds, measures);
  const hasRows = columns.length > 0 && rows.length > 0;
  const tabs: ResultTab[] = ["table", ...(hasRows ? (["chart"] as const) : []), ...(Object.keys(extraTabs) as Array<"plan" | "sql">)];
  const tab = tabs.includes(view.tab) ? view.tab : "table";
  const selectedRow = selected === null ? undefined : rows[selected];

  const text = (format: ExportFormat): string =>
    exportRows(
      { columns: order.map((index) => columns[index]!.name), rows: visible.map((row) => order.map((index) => rows[row]![index])) },
      format,
    );
  const copy = (value: string): void => {
    void deps.copy(value).then(() => onNotify("export.copied"), () => onNotify("export.copyFailed"));
  };
  const download = (): void => {
    // The BOM makes Excel read the file as UTF-8.
    const url = URL.createObjectURL(new Blob(["\ufeff", text("csv")], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "query-result.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  const endDrag = ({ active, over }: DragEndEvent): void => {
    setDragging(null);
    if (!over) return;
    const column = columnOf(active.id);
    if (over.id === CHART_ZONE_ID) {
      setView({ chart: suggestChart(kinds, measures, column), tab: "chart" });
      return;
    }
    const target = columnOf(over.id);
    if (target !== column) setView({ order: arrayMove(view.order, view.order.indexOf(column), view.order.indexOf(target)) });
  };
  const rowJson = (row: readonly unknown[]): string => JSON.stringify(rowObject(columns.map((column) => column.name), row), null, 2);

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={detectCollision}
      onDragStart={({ active }) => setDragging(columnOf(active.id))}
      onDragCancel={() => setDragging(null)}
      onDragEnd={endDrag}
    >
      <div className="relative">
        <ResultToolbar columns={columns} view={{ ...view, tab }} tabs={tabs} onView={setView} onCopy={(format) => copy(text(format))} onDownload={download} />
        {dragging === null ? null : <ChartDropZone />}
      </div>
      {tab === "table" && !hasRows ? <p className="px-4 pb-5 pt-2 text-[12.5px] text-muted-foreground">{t("table.empty")}</p> : null}
      {tab === "table" && hasRows ? (
        <>
          <ResultGrid
            columns={columns}
            kinds={kinds}
            rows={rows}
            visible={visible}
            order={order}
            widths={view.widths}
            sort={view.sort}
            expanded={view.expanded}
            selected={selected}
            onSort={(sort) => setView({ sort })}
            onResize={(column, width) => setView({ widths: { ...view.widths, [column]: width } })}
            onSelect={setSelected}
          />
          <p className="px-4 py-2 text-[11px] text-muted-foreground">
            {visible.length === rows.length ? t("table.rows", { count: rows.length }) : t("table.matching", { count: visible.length, total: rows.length })}
            {result.truncated ? ` · ${t("table.truncated")}` : ""}
          </p>
          {selectedRow && selected !== null ? (
            <RowDetail
              columns={columns}
              row={selectedRow}
              number={selected + 1}
              onQuote={() => deps.insertText(`${t("row.quoteIntro")}\n\`\`\`json\n${rowJson(selectedRow)}\n\`\`\`\n`)}
              onCopy={() => copy(rowJson(selectedRow))}
              onClose={() => setSelected(null)}
            />
          ) : null}
        </>
      ) : null}
      {tab === "chart" ? (
        <>
          <ChartView columns={columns} kinds={kinds} measures={measures} rows={rows} visible={visible} spec={chart} onChange={(next) => setView({ chart: next })} />
          {result.truncated ? <p className="px-4 pb-3 text-[11px] text-muted-foreground">{t("chart.partial", { count: rows.length })}</p> : null}
        </>
      ) : null}
      {tab === "plan" || tab === "sql" ? extraTabs[tab] : null}
      {/* The conversation list is transformed, which would offset a fixed-position overlay inside it. */}
      {createPortal(
        <div data-vetta-plugin-root={PLUGIN_ID} className="contents">
          <DragOverlay dropAnimation={null}>
            {dragging === null ? null : (
              <span className="flex h-8 w-max cursor-grabbing items-center rounded-lg bg-primary px-3 font-mono text-[12px] font-medium text-primary-foreground shadow-lg">
                {columns[dragging]?.name}
              </span>
            )}
          </DragOverlay>
        </div>,
        document.body,
      )}
    </DndContext>
  );
}
