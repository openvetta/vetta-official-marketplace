/** 950 → "950", 14486 → "14.5k", 133156 → "133k", 1250000 → "1.3M". Negative values read as zero. */
export function formatTokenCount(value: number): string {
  const count = Math.max(0, Math.round(value));
  if (count < 1_000) return String(count);
  const [scaled, unit] = count < 999_500 ? [count / 1_000, "k"] : [count / 1_000_000, "M"];
  return `${scaled < 100 ? scaled.toFixed(1).replace(/\.0$/u, "") : Math.round(scaled)}${unit}`;
}
