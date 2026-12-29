import type { ResultColumn } from "../../../../service/src/contract";

const NUMERIC_TYPE = /^(?:unsigned )?(?:(?:tiny|small|medium|big)?int(?:eger)?\d*|(?:small|big)?serial\d*|numeric|number|decimal|float\d*|double(?: precision)?|real|money)\b/iu;
const TIME_TYPE = /^(?:date|datetime|timestamp)/iu;
const TIME_VALUE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}|$)/u;
const ID_NAME = /(?:^|_)(?:id|uuid)$|[a-z]Id$/u;

export type ColumnKind = "number" | "time" | "boolean" | "text";

/** Database types win; engines that report none are judged by their values. */
export function columnKind(column: ResultColumn, rows: readonly unknown[][], index: number): ColumnKind {
  const type = column.type ?? "";
  if (NUMERIC_TYPE.test(type)) return "number";
  if (TIME_TYPE.test(type)) return "time";
  const values = rows.slice(0, 200).map((row) => row[index]).filter((value) => value !== null && value !== undefined);
  if (values.length === 0) return "text";
  if (values.every((value) => typeof value === "boolean")) return "boolean";
  if (!type && values.every((value) => typeof value === "number")) return "number";
  if (!type && values.every((value) => typeof value === "string" && TIME_VALUE.test(value))) return "time";
  return "text";
}

/** Adding up or comparing the size of ids means nothing. */
export function isMeasure(column: ResultColumn, kind: ColumnKind): boolean {
  return kind === "number" && !ID_NAME.test(column.name);
}

export function cellText(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

export function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Parses JSON objects and arrays so the detail view can indent them. */
export function prettyValue(value: unknown): string {
  if (typeof value === "string" && /^\s*[[{]/u.test(value)) {
    try {
      return JSON.stringify(JSON.parse(value), null, 2);
    } catch {
      return value;
    }
  }
  return value !== null && typeof value === "object" ? JSON.stringify(value, null, 2) : cellText(value);
}
