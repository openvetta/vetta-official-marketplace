import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SeriesResponse } from "../../service/src/contract";
import { TrendChart } from "../features/workbench/components/trend-chart";
import { setTestLocale, useTestTranslation } from "./translation";

vi.mock("@vetta-org/plugin-sdk", async (original) => {
  const actual = await original<typeof import("@vetta-org/plugin-sdk")>();
  return { ...actual, useTranslation: () => useTestTranslation() };
});

afterEach(() => {
  cleanup();
  setTestLocale("en");
});

const step = 300_000;

const gapSeries: SeriesResponse = {
  connectionId: "fixture-pg",
  metric: "response_ms",
  from: 0,
  to: 1_800_000,
  stepSec: 300,
  points: [
    { timestamp: 0, value: 10 },
    { timestamp: step, value: 12 },
    { timestamp: step * 2, value: null },
    { timestamp: step * 3, value: 15 },
    { timestamp: step * 4, value: 14 },
  ],
  gaps: [{ from: step * 2, to: step * 3 }],
};

describe("TrendChart", () => {
  it("breaks the line at gaps and null points instead of bridging them", () => {
    const { container } = render(
      <TrendChart series={gapSeries} metric="response_ms" range="1h" loading={false} error={null} />,
    );
    const segments = container.querySelectorAll("[data-trend-segment]");
    expect(segments).toHaveLength(2);
    for (const segment of segments) {
      expect(segment.getAttribute("d") ?? "").not.toContain("Q");
    }
    // No grid lines in the chart.
    expect(container.querySelectorAll("line")).toHaveLength(0);
    const caption = container.querySelector("figcaption")?.textContent ?? "";
    expect(caption).toContain("Response time");
    expect(caption).toContain("14 ms");
    expect(screen.getByText(/Gaps without data: 1/)).toBeTruthy();
  });

  it("shows time and value on hover and keyboard focus", () => {
    const { container } = render(
      <TrendChart series={gapSeries} metric="response_ms" range="1h" loading={false} error={null} />,
    );
    const chart = screen.getByTestId("trend-chart");
    fireEvent.focus(chart);
    expect(screen.getByTestId("trend-tooltip").textContent).toContain("14 ms");
    fireEvent.keyDown(chart, { key: "ArrowLeft" });
    expect(screen.getByTestId("trend-tooltip").textContent).toContain("15 ms");

    // Pointer hover over a point shows that point's value.
    const hitCircles = container.querySelectorAll("svg circle[r='10']");
    expect(hitCircles.length).toBeGreaterThan(0);
    fireEvent.mouseEnter(hitCircles[0]);
    expect(screen.getByTestId("trend-tooltip").textContent).toContain("10 ms");
    expect(screen.getByTestId("trend-tooltip").textContent).toMatch(/\d/);
  });

  it("draws straight line segments and hides point dots when there are many points", () => {
    const points = Array.from({ length: 31 }, (_, index) => ({
      timestamp: index * step,
      value: 10 + (index % 5),
    }));
    const series: SeriesResponse = {
      ...gapSeries,
      points,
      gaps: [],
    };
    const { container } = render(
      <TrendChart series={series} metric="response_ms" range="24h" loading={false} error={null} />,
    );
    expect(container.querySelector("[data-trend-segment]")?.getAttribute("d") ?? "").not.toContain("Q");
    expect(container.querySelectorAll("svg circle[r='2.4']")).toHaveLength(0);
    expect(container.querySelectorAll("svg circle[r='10']")).toHaveLength(31);
  });

  it("breaks the line across a null value even without explicit gap ranges", () => {
    const series: SeriesResponse = {
      ...gapSeries,
      gaps: [],
    };
    const { container } = render(
      <TrendChart series={series} metric="response_ms" range="1h" loading={false} error={null} />,
    );
    expect(container.querySelectorAll("[data-trend-segment]")).toHaveLength(2);
  });
});
