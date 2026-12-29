/** Small strict argument readers shared by the tool handlers. */

export interface ParameterIssue {
  field: string;
  message: string;
  allowedValues?: readonly string[];
}

export type ParameterResult<T> = { ok: true; value: T } | { ok: false; issue: ParameterIssue };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function findUnknownKeys(input: Record<string, unknown>, allowed: readonly string[]): string[] {
  const allowedSet = new Set(allowed);
  return Object.keys(input).filter((key) => !allowedSet.has(key));
}

export function readRequiredString(
  input: Record<string, unknown>,
  field: string,
  maxLength: number,
): ParameterResult<string> {
  const raw = input[field];
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return { ok: false, issue: { field, message: `${field} must be a non-empty string (connection id or name).` } };
  }
  if (raw.length > maxLength) {
    return { ok: false, issue: { field, message: `${field} is longer than ${maxLength} characters.` } };
  }
  return { ok: true, value: raw.trim() };
}

export function readOptionalString(
  input: Record<string, unknown>,
  field: string,
  maxLength: number,
): ParameterResult<string | undefined> {
  const raw = input[field];
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return { ok: false, issue: { field, message: `${field} must be a non-empty string when provided.` } };
  }
  if (raw.length > maxLength) {
    return { ok: false, issue: { field, message: `${field} is longer than ${maxLength} characters.` } };
  }
  return { ok: true, value: raw.trim() };
}

export interface IntegerRange {
  min: number;
  max: number;
  defaultValue: number;
}

export function readIntegerInRange(
  input: Record<string, unknown>,
  field: string,
  range: IntegerRange,
): ParameterResult<number> {
  const raw = input[field];
  if (raw === undefined || raw === null) return { ok: true, value: range.defaultValue };
  if (typeof raw !== "number" || !Number.isInteger(raw)) {
    return {
      ok: false,
      issue: { field, message: `${field} must be an integer between ${range.min} and ${range.max}.` },
    };
  }
  if (raw < range.min || raw > range.max) {
    return {
      ok: false,
      issue: { field, message: `${field} must be between ${range.min} and ${range.max} (received ${raw}).` },
    };
  }
  return { ok: true, value: raw };
}

export function readOptionalIntegerInRange(
  input: Record<string, unknown>,
  field: string,
  range: { min: number; max: number },
): ParameterResult<number | undefined> {
  const raw = input[field];
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (typeof raw !== "number" || !Number.isInteger(raw)) {
    return {
      ok: false,
      issue: { field, message: `${field} must be an integer between ${range.min} and ${range.max}.` },
    };
  }
  if (raw < range.min || raw > range.max) {
    return {
      ok: false,
      issue: { field, message: `${field} must be between ${range.min} and ${range.max} (received ${raw}).` },
    };
  }
  return { ok: true, value: raw };
}
