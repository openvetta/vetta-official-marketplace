import type { StatementResult } from "../../service/src/contract";

const MAX_PREVIEW_ROWS = 50;
const MAX_PREVIEW_CHARS = 12_000;
const MAX_CELL_CHARS = 300;

function clipCell(value: unknown): unknown {
  const text = typeof value === "string" ? value : value !== null && typeof value === "object" ? JSON.stringify(value) : null;
  return text !== null && text.length > MAX_CELL_CHARS ? `${text.slice(0, MAX_CELL_CHARS)}…` : value;
}

/** Keeps the first rows that fit, so a wide result cannot flood the model. */
export function previewResult(result: StatementResult, maxChars = MAX_PREVIEW_CHARS): StatementResult {
  const rows: unknown[][] = [];
  let used = 0;
  for (const row of result.rows.slice(0, MAX_PREVIEW_ROWS)) {
    const clipped = row.map(clipCell);
    used += JSON.stringify(clipped).length;
    if (used > maxChars && rows.length > 0) break;
    rows.push(clipped);
  }
  return { ...result, rows };
}
