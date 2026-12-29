import { cellText, toNumber, type ColumnKind } from "./cell-values";

export interface SortState {
  column: number;
  descending: boolean;
}

const INTEGER = /^-?\d+$/u;
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function compareValues(left: unknown, right: unknown, kind: ColumnKind): number {
  if (kind !== "number") return collator.compare(cellText(left), cellText(right));
  // Ids beyond 2^53 would look equal as numbers.
  if (typeof left === "string" && typeof right === "string" && INTEGER.test(left) && INTEGER.test(right)) {
    const difference = BigInt(left) - BigInt(right);
    return difference < 0n ? -1 : difference > 0n ? 1 : 0;
  }
  return (toNumber(left) ?? 0) - (toNumber(right) ?? 0);
}

/** Indexes of the rows to show, in order. NULL always sorts last. */
export function visibleRows(
  rows: readonly unknown[][],
  { filter, sort, kinds }: { filter: string; sort: SortState | null; kinds: readonly ColumnKind[] },
): number[] {
  const needle = filter.trim().toLowerCase();
  const indexes = rows.flatMap((row, index) =>
    !needle || row.some((value) => cellText(value).toLowerCase().includes(needle)) ? [index] : [],
  );
  if (!sort) return indexes;
  const { column, descending } = sort;
  return indexes.sort((a, b) => {
    const left = rows[a]![column];
    const right = rows[b]![column];
    const leftEmpty = left === null || left === undefined;
    const rightEmpty = right === null || right === undefined;
    if (leftEmpty || rightEmpty) return Number(leftEmpty) - Number(rightEmpty) || a - b;
    const order = compareValues(left, right, kinds[column]!);
    return (descending ? -order : order) || a - b;
  });
}

/** First click ascending, second descending, third back to the database's order. */
export function nextSort(current: SortState | null, column: number): SortState | null {
  if (current?.column !== column) return { column, descending: false };
  return current.descending ? null : { column, descending: true };
}
