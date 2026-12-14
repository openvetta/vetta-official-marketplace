/** The catalog has no plural rules, so countable phrases ship as `<key>.one` and `<key>.other`. */
export function countKey(key: string, count: number): string {
  return `${key}.${count === 1 ? "one" : "other"}`;
}
