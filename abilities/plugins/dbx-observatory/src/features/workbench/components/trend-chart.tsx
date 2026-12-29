import { useTranslation } from "@vetta-org/plugin-sdk";
import { useMemo, useState, type KeyboardEvent, type ReactElement } from "react";
import type { MetricKey, SeriesResponse, ServiceFailure } from "../../../../service/src/contract";
import {
  formatAxisTime,
  formatDateTime,
  formatMetricValue,
  isFiniteNumber,
  type TimeRangeKey,
} from "../../../shared/formatters/metric-formatters";
import { failureText } from "../../../shared/i18n/failure-copy";

interface TrendChartProps {
  series: SeriesResponse | null;
  metric: MetricKey;
  range: TimeRangeKey;
  loading: boolean;
  error: ServiceFailure | null;
}

interface TrendValuePoint {
  timestamp: number;
  value: number;
  key: number;
}

const WIDTH = 640;
const HEIGHT = 160;
const PAD_X = 4;
const PAD_Y = 16;

function buildSegments(
  series: SeriesResponse,
): { valuePoints: TrendValuePoint[]; segments: TrendValuePoint[][] } {
  const sorted = [...series.points].sort((a, b) => a.timestamp - b.timestamp);
  const stepMs = series.stepSec > 0 ? series.stepSec * 1000 : 0;
  const valuePoints: TrendValuePoint[] = [];
  const segments: TrendValuePoint[][] = [];
  let current: TrendValuePoint[] = [];
  let previous: { timestamp: number; value: number | null } | null = null;

  const hasGapBetween = (previousTimestamp: number, nextTimestamp: number): boolean => {
    if (nextTimestamp <= previousTimestamp) return false;
    if (series.gaps.some((gap) => gap.from < nextTimestamp && gap.to > previousTimestamp)) {
      return true;
    }
    return stepMs > 0 && nextTimestamp - previousTimestamp > stepMs * 1.5;
  };

  for (const point of sorted) {
    if (!isFiniteNumber(point.value)) {
      if (current.length > 0) {
        segments.push(current);
        current = [];
      }
      previous = { timestamp: point.timestamp, value: null };
      continue;
    }
    const valuePoint: TrendValuePoint = {
      timestamp: point.timestamp,
      value: point.value,
      key: valuePoints.length,
    };
    valuePoints.push(valuePoint);
    const broken =
      previous === null ||
      previous.value === null ||
      hasGapBetween(previous.timestamp, point.timestamp);
    if (broken) {
      if (current.length > 0) segments.push(current);
      current = [valuePoint];
    } else {
      current.push(valuePoint);
    }
    previous = { timestamp: point.timestamp, value: point.value };
  }
  if (current.length > 0) segments.push(current);
  return { valuePoints, segments };
}

/** Lightweight SVG line chart: no chart library, no grid lines, gaps stay disconnected. */
export function TrendChart({ series, metric, range, loading, error }: TrendChartProps): ReactElement {
  const { t, locale } = useTranslation();
  const [activeKey, setActiveKey] = useState<number | null>(null);

  const geometry = useMemo(() => {
    if (!series) return null;
    const { valuePoints, segments } = buildSegments(series);
    const from = series.from;
    const to = series.to;
    const span = Math.max(1, to - from);
    const xOf = (timestamp: number): number =>
      PAD_X + ((timestamp - from) / span) * (WIDTH - PAD_X * 2);

    let minValue = 0;
    let maxValue = 1;
    if (valuePoints.length > 0) {
      minValue = Math.min(...valuePoints.map((point) => point.value));
      maxValue = Math.max(...valuePoints.map((point) => point.value));
      if (minValue === maxValue) {
        const pad = Math.max(Math.abs(minValue) * 0.1, 1);
        minValue -= pad;
        maxValue += pad;
      } else {
        const pad = (maxValue - minValue) * 0.12;
        minValue -= pad;
        maxValue += pad;
      }
    }
    const yOf = (value: number): number =>
      PAD_Y + (1 - (value - minValue) / (maxValue - minValue)) * (HEIGHT - PAD_Y * 2);

    const coordinate = (point: TrendValuePoint): { x: number; y: number } => ({
      x: xOf(point.timestamp),
      y: yOf(point.value),
    });

    const paths = segments
      .filter((segment) => segment.length > 1)
      .map((segment) => {
        const coords = segment.map(coordinate);
        return coords
          .map(
            (coord, index) =>
              `${index === 0 ? "M" : "L"} ${coord.x.toFixed(2)} ${coord.y.toFixed(2)}`,
          )
          .join(" ");
      });

    return {
      valuePoints,
      segments,
      paths,
      from,
      to,
      xOf,
      yOf,
      coordinate,
    };
  }, [series]);

  if (loading) {
    return (
      <div className="flex h-40 items-center justify-center rounded-xl bg-foreground/[0.03] text-[12px] text-muted-foreground">
        {t("common.loading")}
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-40 items-center justify-center rounded-xl bg-foreground/[0.03] px-4 text-center text-[12px] text-muted-foreground">
        {failureText(error.code, t)}
      </div>
    );
  }

  if (!series || !geometry || geometry.valuePoints.length === 0) {
    return (
      <div className="flex h-40 items-center justify-center rounded-xl bg-foreground/[0.03] px-4 text-center text-[12px] text-muted-foreground">
        {t("trend.empty")}
      </div>
    );
  }

  const { valuePoints, paths, from, to, xOf, yOf, coordinate } = geometry;
  const showDots = valuePoints.length <= 30;
  const latestPoint = valuePoints[valuePoints.length - 1];
  const values = valuePoints.map((point) => point.value);
  const minPoint = Math.min(...values);
  const maxPoint = Math.max(...values);
  const gapCount = series.gaps.filter((gap) => gap.to > gap.from).length;
  const metricLabel = t(`metric.${metric}`);
  const latestText = formatMetricValue(metric, latestPoint.value, locale);
  const minText = formatMetricValue(metric, minPoint, locale);
  const maxText = formatMetricValue(metric, maxPoint, locale);
  const altText = [
    t("trend.altText", {
      metric: metricLabel,
      from: formatDateTime(from, locale),
      to: formatDateTime(to, locale),
      count: valuePoints.length,
      latest: latestText,
      min: minText,
      max: maxText,
    }),
    gapCount > 0 ? t("trend.altGaps", { count: gapCount }) : "",
  ]
    .filter(Boolean)
    .join(" ");

  const activePoint =
    activeKey === null ? null : valuePoints.find((point) => point.key === activeKey) ?? null;

  const moveActive = (delta: number): void => {
    const currentIndex = activePoint
      ? valuePoints.findIndex((point) => point.key === activePoint.key)
      : valuePoints.length - 1;
    const nextIndex = Math.min(
      valuePoints.length - 1,
      Math.max(0, currentIndex + delta),
    );
    setActiveKey(valuePoints[nextIndex].key);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      moveActive(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      moveActive(1);
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveKey(valuePoints[0].key);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveKey(valuePoints[valuePoints.length - 1].key);
    }
  };

  const activeCoord = activePoint ? coordinate(activePoint) : null;

  return (
    <figure
      tabIndex={0}
      role="group"
      aria-label={altText}
      data-testid="trend-chart"
      className="relative m-0 outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onKeyDown={onKeyDown}
      onFocus={() => {
        if (activeKey === null) setActiveKey(latestPoint.key);
      }}
      onBlur={() => setActiveKey(null)}
    >
      <figcaption className="sr-only">{altText}</figcaption>
      <div className="relative">
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          className="h-40 w-full overflow-visible text-primary"
        >
          {paths.map((d, index) => (
            <path
              key={`segment-${index}`}
              data-trend-segment
              d={d}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {valuePoints.map((point) => {
            const { x, y } = coordinate(point);
            const active = activeKey === point.key;
            return (
              <g key={point.key}>
                {showDots || active ? (
                  <circle
                    cx={x}
                    cy={y}
                    r={active ? 4 : 2.4}
                    fill="currentColor"
                  />
                ) : null}
                <circle
                  cx={x}
                  cy={y}
                  r={10}
                  fill="transparent"
                  pointerEvents="all"
                  onMouseEnter={() => setActiveKey(point.key)}
                  onMouseLeave={() => setActiveKey(null)}
                />
              </g>
            );
          })}
        </svg>
        {activePoint && activeCoord ? (
          <div
            data-testid="trend-tooltip"
            role="status"
            className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-[120%] whitespace-nowrap rounded-lg bg-foreground px-2 py-1 text-[11px] text-background"
            style={{
              left: `${(xOf(activePoint.timestamp) / WIDTH) * 100}%`,
              top: `${(yOf(activePoint.value) / HEIGHT) * 100}%`,
            }}
          >
            <span className="mr-1.5 text-muted-foreground">
              {formatDateTime(activePoint.timestamp, locale)}
            </span>
            <span className="font-medium tabular-nums">
              {formatMetricValue(metric, activePoint.value, locale)}
            </span>
          </div>
        ) : null}
      </div>
      <div className="mt-1.5 flex items-center justify-between text-[10px] tabular-nums text-muted-foreground">
        <span>{formatAxisTime(from, range, locale)}</span>
        <span>{formatAxisTime(to, range, locale)}</span>
      </div>
      <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
        {t("trend.summary", { latest: latestText, min: minText, max: maxText })}
        {gapCount > 0 ? ` · ${t("trend.gapNote", { count: gapCount })}` : ""}
      </p>
      <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground/80">
        {t("trend.keyboardHint")}
      </p>
    </figure>
  );
}
