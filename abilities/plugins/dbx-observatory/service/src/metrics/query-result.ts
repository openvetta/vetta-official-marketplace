export type { DbxQueryResult } from "../contract";
import type { DbxQueryResult } from "../contract";

export type RowRecord = Record<string, unknown>;

/**
 * Converts positional rows to objects keyed by lower-cased column names.
 * Unknown or malformed input yields an empty list instead of throwing.
 */
export function toRecords(result: DbxQueryResult | null | undefined): RowRecord[] {
  if (!result || !Array.isArray(result.columns) || !Array.isArray(result.rows)) {
    return [];
  }
  const columns = result.columns.map((column) => String(column).toLowerCase());
  const records: RowRecord[] = [];
  for (const row of result.rows) {
    if (!Array.isArray(row)) {
      continue;
    }
    const record: RowRecord = {};
    for (let index = 0; index < columns.length; index += 1) {
      record[columns[index]] = row[index];
    }
    records.push(record);
  }
  return records;
}

export function firstRecord(
  result: DbxQueryResult | null | undefined,
): RowRecord | null {
  return toRecords(result)[0] ?? null;
}

export function toNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "bigint") {
    const converted = Number(value);
    return Number.isFinite(converted) ? converted : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") {
      return null;
    }
    const converted = Number(trimmed);
    return Number.isFinite(converted) ? converted : null;
  }
  return null;
}

export function toStringValue(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const text = typeof value === "string" ? value : String(value);
  return text === "" ? null : text;
}

export function toBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    if (value === 1) return true;
    if (value === 0) return false;
    return null;
  }
  if (typeof value === "bigint") {
    if (value === 1n) return true;
    if (value === 0n) return false;
    return null;
  }
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "t", "1", "yes", "y", "on"].includes(normalized)) {
      return true;
    }
    if (["false", "f", "0", "no", "n", "off"].includes(normalized)) {
      return false;
    }
  }
  return null;
}

export function resultExecutionMs(
  result: DbxQueryResult | null | undefined,
): number | null {
  return toNumber(result?.execution_time_ms);
}

export function resultTruncated(
  result: DbxQueryResult | null | undefined,
): boolean {
  return result?.truncated === true;
}
