const UNITS = ["B", "KB", "MB", "GB", "TB"];

/** `1.4 GB`. Three significant digits, 1024-based like Docker's memory figures. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), UNITS.length - 1);
  const value = bytes / 1024 ** exponent;
  return `${value >= 100 || exponent === 0 ? Math.round(value) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${UNITS[exponent]}`;
}

const DISK_UNITS = ["B", "kB", "MB", "GB", "TB", "PB"];

/** `37.38 GB`. Decimal units with four significant digits, matching `docker system df` output. */
export function formatDiskBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1000)), DISK_UNITS.length - 1);
  const value = bytes / 1000 ** exponent;
  const text = exponent === 0 ? String(Math.round(bytes)) : String(Number(value.toPrecision(4)));
  return `${text} ${DISK_UNITS[exponent]}`;
}

export function formatRate(bytesPerSecond: number): string {
  return `${formatBytes(bytesPerSecond)}/s`;
}

export function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return "0%";
  return `${value >= 10 || value === 0 ? Math.round(value) : value.toFixed(1)}%`;
}
