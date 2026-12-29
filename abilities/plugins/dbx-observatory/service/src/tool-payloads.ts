import type { ResultColumn, SchemaMatch, StatementResult, TableDetail, TableSummary } from "./contract";

type JsonRecord = Record<string, unknown>;

const record = (value: unknown): JsonRecord | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as JsonRecord) : null;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
const count = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/** Reads one dbx-mcp result; null when the payload has no recognizable result shape. */
export function toStatement(value: unknown): StatementResult | null {
  const raw = record(value);
  if (!raw || !Array.isArray(raw.columns)) return null;
  if (raw.execution_error === true) {
    const message = text(raw.error_message) ?? "The statement failed.";
    return {
      columns: [],
      rows: [],
      affectedRows: 0,
      executionMs: count(raw.execution_time_ms),
      truncated: false,
      error: message.replace(/\s*SQL text omitted from user-facing error;[^\n]*/u, "").trim(),
    };
  }
  const types = list(raw.column_types);
  const columns: ResultColumn[] = raw.columns.map((name, index) => ({ name: String(name), type: text(types[index]) }));
  return {
    columns,
    rows: list(raw.rows).map((row) => {
      if (Array.isArray(row)) return row;
      const named = record(row);
      return named ? columns.map((column) => named[column.name] ?? null) : [row];
    }),
    affectedRows: count(raw.affected_rows),
    executionMs: count(raw.execution_time_ms),
    truncated: raw.truncated === true || raw.has_more === true,
    error: null,
  };
}

/** A single statement arrives as `result`, a script as `results`. */
export function toStatements(value: unknown): StatementResult[] {
  const raw = record(value);
  if (!raw) return [];
  const candidates = Array.isArray(raw.results) ? raw.results : [raw.result ?? raw];
  return candidates.map(toStatement).filter((item): item is StatementResult => item !== null);
}

function toTable(value: unknown): TableSummary | null {
  const raw = record(value);
  const name = text(raw?.name);
  return raw && name ? { name, type: text(raw.type) ?? "TABLE", comment: text(raw.comment) } : null;
}

export function toTables(value: unknown): TableSummary[] {
  return list(record(value)?.tables).map(toTable).filter((item): item is TableSummary => item !== null);
}

export function toTableDetails(value: unknown): TableDetail[] {
  return list(record(value)?.tables).flatMap((item) => {
    const table = toTable(item);
    if (!table) return [];
    const columns = list(record(item)?.columns).flatMap((entry) => {
      const column = record(entry);
      const name = text(column?.name);
      if (!column || !name) return [];
      return [
        {
          name,
          type: text(column.type) ?? "",
          nullable: column.nullable !== false,
          primaryKey: column.key === "PRI",
          defaultValue: text(column.default),
          comment: text(column.comment),
        },
      ];
    });
    return [{ ...table, columns }];
  });
}

export function toMatches(value: unknown): SchemaMatch[] {
  return list(record(value)?.matches).flatMap((item) => {
    const raw = record(item);
    const table = text(raw?.table);
    return raw && table ? [{ table, hit: text(raw.hit) ?? "", comment: text(raw.comment) }] : [];
  });
}
