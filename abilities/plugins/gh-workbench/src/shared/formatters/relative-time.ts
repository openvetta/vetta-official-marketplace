/** "3m" / "5h" / "2d" style age, or a short date past a month, in the given locale. */
export function relativeTime(iso: string | number, locale: string, now = Date.now()): string {
    const time = typeof iso === "number" ? iso : Date.parse(iso);
    if (!Number.isFinite(time)) return "";
    const seconds = Math.round((time - now) / 1000);
    const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "narrow" });
    const abs = Math.abs(seconds);
    if (abs < 60) return format.format(seconds, "second");
    if (abs < 3600) return format.format(Math.round(seconds / 60), "minute");
    if (abs < 86_400) return format.format(Math.round(seconds / 3600), "hour");
    if (abs < 30 * 86_400) return format.format(Math.round(seconds / 86_400), "day");
    return new Date(time).toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" });
}
