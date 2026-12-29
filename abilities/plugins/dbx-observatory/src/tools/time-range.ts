/** Strict time-window parsing for the series tool. */

export const MIN_RANGE_MS = 60_000;
export const MAX_RANGE_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;
export const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
export const DEFAULT_RANGE_MS = 6 * 60 * 60 * 1000;
export const MIN_STEP_SEC = 60;
export const MAX_STEP_SEC = 86_400;

export type TimeRangeResult =
  | { ok: true; from: number; to: number }
  | { ok: false; field: "from" | "to"; message: string };

function parseInstant(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function resolveTimeRange(input: Record<string, unknown>, now: number): TimeRangeResult {
  const rawFrom = input.from;
  const rawTo = input.to;

  let to = now;
  if (rawTo !== undefined && rawTo !== null) {
    const parsed = parseInstant(rawTo);
    if (parsed === null) {
      return {
        ok: false,
        field: "to",
        message: "to must be an ISO 8601 timestamp or epoch milliseconds.",
      };
    }
    to = parsed;
  }

  let from = to - DEFAULT_RANGE_MS;
  if (rawFrom !== undefined && rawFrom !== null) {
    const parsed = parseInstant(rawFrom);
    if (parsed === null) {
      return {
        ok: false,
        field: "from",
        message: "from must be an ISO 8601 timestamp or epoch milliseconds.",
      };
    }
    from = parsed;
  }

  if (to <= from) {
    return { ok: false, field: "to", message: "to must be later than from." };
  }
  const span = to - from;
  if (span < MIN_RANGE_MS) {
    return { ok: false, field: "to", message: "The time range must be at least 60 seconds." };
  }
  if (span > MAX_RANGE_MS) {
    return {
      ok: false,
      field: "from",
      message: "The time range may span at most 30 days. Narrow from/to and call the tool again.",
    };
  }
  if (to > now + MAX_FUTURE_SKEW_MS) {
    return { ok: false, field: "to", message: "to is in the future; use a time no later than now." };
  }
  if (from < now - MAX_AGE_MS) {
    return {
      ok: false,
      field: "from",
      message: "from is older than the maximum retention window of 365 days.",
    };
  }
  return { ok: true, from, to };
}
