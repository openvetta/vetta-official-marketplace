const pad = (value: number) => String(value).padStart(2, "0");

/** ISO time in the user's own time zone, so that a model reading it does not have to convert from UTC. */
export function toLocalIso(iso: string | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  const offset = -date.getTimezoneOffset();
  const zone = `${offset < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}${zone}`;
}

/** Time for today, date for anything older. */
export function formatFileTime(iso: string | undefined, locale: string, now = new Date()): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  return date.toLocaleDateString(locale, { ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }), month: "short", day: "numeric" });
}
