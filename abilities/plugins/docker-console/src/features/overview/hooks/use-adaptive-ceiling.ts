import { useEffect, useState } from "react";
import { nextCeiling } from "../services/chart-scale";

/** Keeps a nice y-axis ceiling across samples; raises immediately, lowers with hysteresis. */
export function useAdaptiveCeiling(max: number | null, ceilings: readonly number[]): number | null {
  const [ceiling, setCeiling] = useState<number | null>(() => (max === null ? null : nextCeiling(null, max, ceilings)));
  const target = max === null ? null : nextCeiling(ceiling, max, ceilings);

  useEffect(() => {
    if (target !== null && target !== ceiling) setCeiling(target);
  }, [ceiling, target]);

  return target;
}
