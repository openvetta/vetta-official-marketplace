import type { ReactElement } from "react";

/**
 * A line with a faint fill, stretched to its box; size it with `className`. The newest value sits at
 * the right edge and `capacity` fixes the time scale, so a short history does not look like a long one.
 */
export function Sparkline({ values, max, capacity = values.length, className = "h-8 w-full text-sky-500", label }: {
  values: readonly number[]; max?: number; capacity?: number; className?: string; label?: string;
}): ReactElement {
  const ceiling = Math.max(max ?? 0, ...values, 1e-9);
  const span = Math.max(capacity - 1, 1);
  const points = values.map((value, index) => `${(((span - (values.length - 1 - index)) / span) * 100).toFixed(2)},${(98 - (Math.max(value, 0) / ceiling) * 96).toFixed(2)}`);
  const first = points[0]?.split(",")[0];
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} className={className}>
      {points.length > 1 ? (
        <>
          <polygon points={`${first},100 ${points.join(" ")} 100,100`} fill="currentColor" opacity="0.12" />
          <polyline points={points.join(" ")} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </>
      ) : null}
    </svg>
  );
}
