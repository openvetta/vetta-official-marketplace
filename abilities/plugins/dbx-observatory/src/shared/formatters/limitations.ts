import type { CapabilityLimitation } from "../../../service/src/contract";

/** Same code from overview and detail responses is shown once, keeping the first copy. */
export function mergeLimitations(
  ...lists: Array<readonly CapabilityLimitation[] | undefined>
): CapabilityLimitation[] {
  const byCode = new Map<string, CapabilityLimitation>();
  for (const list of lists) {
    for (const item of list ?? []) {
      if (!byCode.has(item.code)) byCode.set(item.code, item);
    }
  }
  return [...byCode.values()];
}
