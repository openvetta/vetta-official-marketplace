import { cellText } from "./cell-values";

export type ExportFormat = "csv" | "json" | "markdown";

export interface ExportTable {
  columns: string[];
  rows: unknown[][];
}

const csvCell = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  const text = cellText(value);
  return /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
const markdownCell = (value: unknown): string => cellText(value).replaceAll("|", "\\|").replace(/\r?\n/gu, " ");

export function rowObject(columns: readonly string[], row: readonly unknown[]): Record<string, unknown> {
  const object: Record<string, unknown> = {};
  columns.forEach((column, index) => {
    // A join can return the same name twice; keep both values.
    let name = column;
    for (let copy = 2; Object.hasOwn(object, name); copy += 1) name = `${column}_${copy}`;
    object[name] = row[index] ?? null;
  });
  return object;
}

export function exportRows({ columns, rows }: ExportTable, format: ExportFormat): string {
  if (format === "json") return JSON.stringify(rows.map((row) => rowObject(columns, row)), null, 2);
  if (format === "csv") return [columns, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
  const line = (cells: readonly unknown[]): string => `| ${cells.map(markdownCell).join(" | ")} |`;
  return [line(columns), `|${" --- |".repeat(columns.length)}`, ...rows.map(line)].join("\n");
}
