import type { ReactElement } from "react";
import type { ChartWindow } from "../services/chart-scale";

const VIEW_WIDTH = 1000;
const VIEW_HEIGHT = 120;
const TOP = 8;
const BOTTOM = 116;

/** A filled line chart over a time window, scaled to the adaptive `ceiling`. */
export function SystemChart({ range, ceiling, label, className = "text-foreground" }: {
  range: ChartWindow;
  ceiling: number | null;
  label: string;
  className?: string;
}): ReactElement {
  const span = Math.max(range.end - range.start, 1);
  const scaleCeiling = ceiling && ceiling > 0 ? ceiling : 1;
  const points = range.samples.map((sample) => ({
    x: Math.min(Math.max(((sample.at - range.start) / span) * VIEW_WIDTH, 0), VIEW_WIDTH),
    y: BOTTOM - Math.min(Math.max(sample.value / scaleCeiling, 0), 1) * (BOTTOM - TOP)
  }));
  const polyline = points.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(" ");
  const area = points.length > 1 ? `${points[0]!.x.toFixed(1)},${VIEW_HEIGHT} ${polyline} ${points[points.length - 1]!.x.toFixed(1)},${VIEW_HEIGHT}` : "";
  const last = points[points.length - 1];

  return (
    <svg
      viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
      className={`h-20 w-full ${className}`}
    >
      {[TOP, (TOP + BOTTOM) / 2, BOTTOM - (BOTTOM - TOP) * 0.25].map((y) => (
        <line key={y} x1={0} x2={VIEW_WIDTH} y1={y} y2={y} className="stroke-foreground/[0.06]" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      ))}
      <line x1={0} x2={VIEW_WIDTH} y1={BOTTOM} y2={BOTTOM} className="stroke-foreground/[0.1]" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      {points.length > 1 ? (
        <>
          <polygon points={area} fill="currentColor" opacity={0.09} />
          <polyline points={polyline} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </>
      ) : null}
      {last ? (
        <>
          <circle cx={last.x} cy={last.y} r={8} fill="currentColor" opacity={0.14} />
          <circle cx={last.x} cy={last.y} r={3.5} fill="currentColor" className="motion-safe:animate-pulse" />
        </>
      ) : null}
    </svg>
  );
}
