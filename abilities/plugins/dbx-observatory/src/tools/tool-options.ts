export interface ObservatoryToolOptions {
  /** Injectable clock for deterministic tests; defaults to Date.now. */
  now?: () => number;
  /** Maximum serialized result size in characters; defaults to 24000. */
  maxOutputChars?: number;
}

export const DEFAULT_MAX_OUTPUT_CHARS = 24_000;
export const MIN_MAX_OUTPUT_CHARS = 500;

export function resolveNow(options: ObservatoryToolOptions): () => number {
  return options.now ?? Date.now;
}

export function resolveMaxOutputChars(options: ObservatoryToolOptions): number {
  const value = options.maxOutputChars;
  if (typeof value === "number" && Number.isFinite(value) && value >= MIN_MAX_OUTPUT_CHARS) {
    return Math.floor(value);
  }
  return DEFAULT_MAX_OUTPUT_CHARS;
}
