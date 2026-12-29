import Chart from "chart.js/auto";
import { useEffect, useRef, type ReactElement } from "react";
import type { ChartPoints, ChartType } from "../services/chart-data";

/** Reads on light and dark backgrounds. */
const PALETTE = ["#6366f1", "#14b8a6", "#f59e0b", "#ec4899", "#0ea5e9", "#84cc16", "#a855f7", "#f97316", "#22c55e", "#e11d48"];

export function ChartCanvas({ type, points, label }: { type: ChartType; points: ChartPoints; label: string }): ReactElement {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const data = JSON.stringify([points.labels, points.values]);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const [labels, values] = JSON.parse(data) as [string[], number[]];
    const text = getComputedStyle(canvas.parentElement ?? canvas).color;
    const round = type === "doughnut";
    const chart = new Chart(canvas, {
      type,
      data: {
        labels,
        datasets: [
          {
            label,
            data: values,
            backgroundColor: round ? labels.map((_, index) => PALETTE[index % PALETTE.length]!) : type === "line" ? "#6366f126" : "#6366f1d9",
            borderColor: round ? "transparent" : "#6366f1",
            borderWidth: type === "line" ? 2 : 0,
            ...(type === "bar" ? { borderRadius: 6, maxBarThickness: 40 } : {}),
            ...(type === "line" ? { fill: true, tension: 0.3, pointRadius: labels.length > 60 ? 0 : 2.5 } : {}),
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: round, position: "right", labels: { color: text, usePointStyle: true, boxWidth: 8 } } },
        ...(round
          ? {}
          : {
              scales: {
                x: { grid: { display: false }, border: { display: false }, ticks: { color: text, maxRotation: 40 } },
                y: { beginAtZero: true, grid: { color: "rgba(127,127,127,.12)" }, border: { display: false }, ticks: { color: text } },
              },
            }),
      },
    });
    return () => chart.destroy();
  }, [type, data, label]);
  return (
    <div className="relative h-72 text-muted-foreground">
      <canvas ref={canvasRef} role="img" aria-label={label} />
    </div>
  );
}
