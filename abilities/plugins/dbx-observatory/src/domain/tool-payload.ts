import type { DbxErrorCode, SchemaResponse, StatementResult } from "../../service/src/contract";

/** The connection fields shown to the model and kept with the conversation. */
export interface ConnectionLabel {
  id: string;
  name: string;
  type: string;
}

export type ToolErrorCode = DbxErrorCode | "connection_not_found" | "connection_ambiguous" | "rejected_by_user" | "cancelled";

export interface ToolFailure {
  ok: false;
  error: { code: ToolErrorCode; message: string; nextStep: string; candidates?: unknown[] };
}

export interface QueryPayload {
  ok: true;
  connection: ConnectionLabel;
  database: string | null;
  result: StatementResult;
  /** Rows the user sees; `result.rows` may hold fewer. */
  rowCount: number;
  note: string;
}

export interface ExecutePayload {
  ok: boolean;
  connection: ConnectionLabel;
  database: string | null;
  /** The SQL that actually ran; the user may have edited it. */
  executedSql: string;
  editedByUser: boolean;
  statements: StatementResult[];
  note: string;
}

export interface SchemaPayload {
  ok: true;
  connection: ConnectionLabel;
  database: string | null;
  schema: SchemaResponse;
  note: string;
}

/** Tool results reach the card as text, including ones saved by older versions or cut off by the host. */
export function parsePayload<T extends object>(text: string | undefined): T | ToolFailure | null {
  if (!text) return null;
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" && "ok" in value ? (value as T | ToolFailure) : null;
  } catch {
    return null;
  }
}

export function isFailure(value: object): value is ToolFailure {
  return "ok" in value && value.ok === false && "error" in value;
}
