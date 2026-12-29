import type { LogLevel, LogLine } from "../../../domain/docker-types";

export type LevelFilter = "all" | LogLevel;

export const MAX_LOG_LINES = 5_000;

export interface TextSegment {
  text: string;
  match: boolean;
}

const lineKey = (line: LogLine): string => `${line.timestamp}\u0000${line.stream}\u0000${line.text}`;

function earlier(left: string, right: string): boolean {
  if (left.length === right.length) return left < right;
  const leftMs = Date.parse(left);
  const rightMs = Date.parse(right);
  return Number.isFinite(leftMs) && Number.isFinite(rightMs) ? leftMs < rightMs : false;
}

/**
 * Append newly polled lines. Docker returns the line at `since` again, so a line identical to the
 * current tail and anything older than the tail are dropped.
 */
export function appendLogLines(existing: readonly LogLine[], incoming: readonly LogLine[], limit = MAX_LOG_LINES): LogLine[] {
  if (!incoming.length) return existing as LogLine[];
  const result = [...existing];
  let last = result.at(-1) ?? null;
  let lastKey = last ? lineKey(last) : null;
  for (const line of incoming) {
    const key = lineKey(line);
    if (last) {
      if (key === lastKey) continue;
      if (earlier(line.timestamp, last.timestamp)) continue;
    }
    result.push(line);
    last = line;
    lastKey = key;
  }
  if (result.length <= limit) return result;
  return result.slice(-limit);
}

export function filterLogLines(lines: readonly LogLine[], level: LevelFilter, query: string): LogLine[] {
  const needle = query.trim().toLowerCase();
  if (level === "all" && !needle) return lines as LogLine[];
  return lines.filter((line) => {
    if (level !== "all" && line.level !== level) return false;
    return !needle || line.text.toLowerCase().includes(needle);
  });
}

export function highlightText(text: string, query: string): TextSegment[] {
  const needle = query.trim();
  if (!needle) return [{ text, match: false }];
  const lowerText = text.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  const segments: TextSegment[] = [];
  let cursor = 0;
  for (;;) {
    const found = lowerText.indexOf(lowerNeedle, cursor);
    if (found < 0) break;
    if (found > cursor) segments.push({ text: text.slice(cursor, found), match: false });
    segments.push({ text: text.slice(found, found + needle.length), match: true });
    cursor = found + needle.length;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), match: false });
  return segments.length ? segments : [{ text, match: false }];
}

/** Local wall-clock time from Docker's RFC 3339 timestamp. */
export function formatLogTime(timestamp: string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp.slice(11, 19) || timestamp;
  return date.toLocaleTimeString(undefined, { hour12: false });
}
