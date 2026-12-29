import { cellText, toNumber, type ColumnKind } from "./cell-values";

export type ChartType = "bar" | "line" | "doughnut";
export type Aggregate = "count" | "sum" | "avg";

export interface ChartSpec {
  type: ChartType;
  /** Column on the horizontal axis; rows with the same value are combined. */
  x: number;
  aggregate: Aggregate;
  /** Column to add up or average; unused when counting. */
  y: number | null;
}

export interface ChartPoints {
  labels: string[];
  values: number[];
  /** Groups left out because the chart would be unreadable. */
  hidden: number;
}

const MAX_GROUPS: Record<ChartType, number> = { bar: 30, line: 200, doughnut: 10 };

/** Groups times by hour, day or month so a long range does not become one point per row. */
function timeLabelLength(values: readonly string[]): number {
  const times = values.map((value) => Date.parse(value)).filter(Number.isFinite);
  const days = times.length > 0 ? (times.reduce((a, b) => Math.max(a, b)) - times.reduce((a, b) => Math.min(a, b))) / 86_400_000 : 0;
  if (days > 120) return 7;
  return days > 3 ? 10 : 13;
}

export function chartPoints(
  rows: readonly unknown[][],
  indexes: readonly number[],
  spec: ChartSpec,
  xKind: ColumnKind,
): ChartPoints {
  const texts = indexes.map((index) => cellText(rows[index]![spec.x]));
  const length = xKind === "time" ? timeLabelLength(texts) : Number.POSITIVE_INFINITY;
  const groups = new Map<string, { count: number; sum: number; measured: number }>();
  indexes.forEach((index, position) => {
    const label = texts[position] === "NULL" ? "NULL" : texts[position]!.slice(0, length);
    const group = groups.get(label) ?? { count: 0, sum: 0, measured: 0 };
    group.count += 1;
    const value = spec.y === null ? null : toNumber(rows[index]![spec.y]);
    if (value !== null) {
      group.sum += value;
      group.measured += 1;
    }
    groups.set(label, group);
  });
  const entries = [...groups].map(([label, group]) => ({
    label,
    value:
      spec.aggregate === "count" ? group.count : spec.aggregate === "sum" ? group.sum : group.measured ? group.sum / group.measured : 0,
  }));
  const ordered = xKind === "time" || xKind === "number";
  if (ordered) {
    entries.sort((a, b) => (xKind === "number" ? Number(a.label) - Number(b.label) : a.label.localeCompare(b.label)));
  } else entries.sort((a, b) => b.value - a.value);
  const shown = entries.slice(0, MAX_GROUPS[spec.type]);
  return {
    labels: shown.map((entry) => entry.label),
    values: shown.map((entry) => entry.value),
    hidden: entries.length - shown.length,
  };
}

/** Starts from a chart that is likely useful: a time or category column against the first measure. */
export function suggestChart(kinds: readonly ColumnKind[], measures: readonly number[], x?: number): ChartSpec {
  const time = kinds.indexOf("time");
  const text = kinds.findIndex((kind) => kind === "text" || kind === "boolean");
  const axis = x ?? (time >= 0 ? time : text >= 0 ? text : 0);
  const measure = measures.find((index) => index !== axis) ?? null;
  return { type: kinds[axis] === "time" ? "line" : "bar", x: axis, aggregate: measure === null ? "count" : "sum", y: measure };
}
