import type { SlowQueryEntry } from "../../../../service/src/contract";

export type SlowQuerySortKey =
  | "template"
  | "database"
  | "totalMs"
  | "meanMs"
  | "maxMs"
  | "calls"
  | "rowsExamined"
  | "noIndexUsed";

export type SortDirection = "asc" | "desc";

function valueOf(entry: SlowQueryEntry, key: SlowQuerySortKey): number | string | null {
  switch (key) {
    case "template":
      return entry.template;
    case "database":
      return entry.database;
    case "totalMs":
      return entry.totalMs;
    case "meanMs":
      return entry.meanMs;
    case "maxMs":
      return entry.maxMs;
    case "calls":
      return entry.calls;
    case "rowsExamined":
      return entry.rowsExamined;
    case "noIndexUsed":
      return entry.noIndexUsed;
  }
}

/** Nulls always sort last regardless of direction. */
export function sortSlowQueries(
  entries: readonly SlowQueryEntry[],
  key: SlowQuerySortKey,
  direction: SortDirection,
): SlowQueryEntry[] {
  const factor = direction === "asc" ? 1 : -1;
  return [...entries].sort((left, right) => {
    const a = valueOf(left, key);
    const b = valueOf(right, key);
    if (a === null && b === null) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    if (typeof a === "string" && typeof b === "string") return a.localeCompare(b) * factor;
    return ((a as number) - (b as number)) * factor;
  });
}

export function topSlowQueries(entries: readonly SlowQueryEntry[], limit = 5): SlowQueryEntry[] {
  return sortSlowQueries(entries, "totalMs", "desc").slice(0, limit);
}
