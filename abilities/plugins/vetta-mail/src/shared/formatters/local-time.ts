const pad = (value: number) => String(value).padStart(2, "0");

/** ISO time in the user's own time zone, so that a model reading it does not have to convert from UTC. */
export function toLocalIso(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  const offset = -date.getTimezoneOffset();
  const zone = `${offset < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}${zone}`;
}

export type DayGroup = "today" | "yesterday" | "earlier";

export function dayGroupOf(iso: string | null, now = new Date()): DayGroup {
  if (!iso) return "earlier";
  const day = new Date(iso).toDateString();
  if (day === now.toDateString()) return "today";
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  return day === yesterday.toDateString() ? "yesterday" : "earlier";
}

export function formatClock(iso: string, locale: string): string {
  return new Date(iso).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
}

/** Time for today's mail, date for older mail. */
export function formatMailTime(iso: string | null, locale: string, now = new Date()): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (dayGroupOf(iso, now) === "today") return formatClock(iso, locale);
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString(locale, { ...(sameYear ? {} : { year: "numeric" }), month: "short", day: "numeric" });
}
