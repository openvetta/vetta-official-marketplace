const STEPS: Array<[Intl.RelativeTimeFormatUnit, number]> = [["day", 86_400_000], ["hour", 3_600_000], ["minute", 60_000], ["second", 1_000]];

/** `3 minutes ago` in the given language. A timestamp slightly ahead of the clock reads as now. */
export function formatRelative(at: number, locale: string, now = Date.now()): string {
  const difference = Math.min(at, now) - now;
  const [unit, size] = STEPS.find(([, step]) => Math.abs(difference) >= step) ?? ["second", 1_000];
  return new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" }).format(Math.trunc(difference / size), unit);
}

export function formatClock(at: number, locale: string): string {
  return new Date(at).toLocaleTimeString(locale, { hour12: false });
}

export function formatDateTime(at: number, locale: string): string {
  return new Date(at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
}

/** Compact span such as `4d 3h`, for uptimes. */
export function formatSpan(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const parts: Array<[number, string]> = [[Math.floor(seconds / 86_400), "d"], [Math.floor(seconds / 3_600) % 24, "h"], [Math.floor(seconds / 60) % 60, "m"], [seconds % 60, "s"]];
  const first = parts.findIndex(([value]) => value > 0);
  if (first < 0) return "0s";
  return parts.slice(first, first + 2).filter(([value]) => value > 0).map(([value, unit]) => `${value}${unit}`).join(" ");
}
