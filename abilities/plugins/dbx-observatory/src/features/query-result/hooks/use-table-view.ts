import { useState } from "react";
import type { ResultStore } from "../../../domain/result-store";
import type { ResultColumn } from "../../../../service/src/contract";
import type { ChartSpec } from "../services/chart-data";
import type { SortState } from "../services/table-model";

export type ResultTab = "table" | "chart" | "plan" | "sql";

export interface TableView {
  /** Changes when the columns do, which makes the saved layout meaningless. */
  signature: string;
  tab: ResultTab;
  /** Column indexes in display order. */
  order: number[];
  hidden: number[];
  widths: Record<number, number>;
  sort: SortState | null;
  filter: string;
  chart: ChartSpec | null;
  expanded: boolean;
}

function initialView(columns: readonly ResultColumn[]): TableView {
  return {
    signature: JSON.stringify(columns.map((column) => column.name)),
    tab: "table",
    order: columns.map((_, index) => index),
    hidden: [],
    widths: {},
    sort: null,
    filter: "",
    chart: null,
    expanded: false,
  };
}

/** Card layout that survives the card being unmounted while the conversation scrolls. */
export function useTableView(
  store: ResultStore,
  callId: string,
  columns: readonly ResultColumn[],
): [TableView, (patch: Partial<TableView>) => void] {
  const [saved, setSaved] = useState(() => store.view<TableView>(callId));
  const fresh = initialView(columns);
  const view = saved?.signature === fresh.signature ? saved : { ...fresh, tab: saved?.tab ?? fresh.tab };
  const update = (patch: Partial<TableView>): void => {
    // Reads the store, not the render's copy, so two updates in one event do not undo each other.
    const latest = store.view<TableView>(callId);
    const next = { ...(latest?.signature === fresh.signature ? latest : view), ...patch };
    store.setView(callId, next);
    setSaved(next);
  };
  return [view, update];
}
