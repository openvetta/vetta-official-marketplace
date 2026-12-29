const UNITS: Record<string, number> = {
  b: 1,
  kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12, pb: 1e15,
  kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3, tib: 1024 ** 4, pib: 1024 ** 5
};

/** Read a size printed by the Docker CLI (`140.3MiB`, `1.04kB`). Unknown text counts as 0. */
export function parseSize(text: string | null | undefined): number {
  const match = /^\s*([\d.]+)\s*([a-z]+)/iu.exec(text ?? "");
  if (!match) return 0;
  const unit = UNITS[match[2]!.toLowerCase()];
  const value = Number(match[1]);
  return unit && Number.isFinite(value) ? Math.round(value * unit) : 0;
}

export function parseSizePair(text: string | null | undefined): [number, number] {
  const [first, second] = (text ?? "").split("/");
  return [parseSize(first), parseSize(second)];
}

export function parsePercent(text: string | null | undefined): number {
  const value = Number.parseFloat(text ?? "");
  return Number.isFinite(value) ? value : 0;
}
