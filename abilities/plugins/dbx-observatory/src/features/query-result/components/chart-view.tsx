import { useTranslation } from "@vetta-org/plugin-sdk";
import { MotionSelect } from "@vetta-org/theme-ui/plugin-ui";
import type { ReactElement } from "react";
import type { ResultColumn } from "../../../../service/src/contract";
import type { ColumnKind } from "../services/cell-values";
import { chartPoints, type Aggregate, type ChartSpec, type ChartType } from "../services/chart-data";
import { ChartCanvas } from "./chart-canvas";

interface ChartViewProps {
  columns: readonly ResultColumn[];
  kinds: readonly ColumnKind[];
  measures: readonly number[];
  rows: readonly unknown[][];
  visible: readonly number[];
  spec: ChartSpec;
  onChange: (spec: ChartSpec) => void;
}

const TYPES: ReadonlyArray<[ChartType, string]> = [
  ["bar", "icon-[solar--chart-2-linear]"],
  ["line", "icon-[solar--graph-linear]"],
  ["doughnut", "icon-[solar--pie-chart-2-linear]"],
];

export function ChartView({ columns, kinds, measures, rows, visible, spec, onChange }: ChartViewProps): ReactElement {
  const { t } = useTranslation();
  const points = chartPoints(rows, visible, spec, kinds[spec.x]!);
  const metric = spec.y === null ? t("chart.count") : t(`chart.${spec.aggregate}`, { name: columns[spec.y]!.name });
  const metricOptions = [
    { value: "count", label: t("chart.count") },
    ...measures.flatMap((index) =>
      (["sum", "avg"] as const).map((aggregate) => ({
        value: `${aggregate}:${index}`,
        label: t(`chart.${aggregate}`, { name: columns[index]!.name }),
      })),
    ),
  ];
  return (
    <div className="px-3 pb-3">
      <div className="flex flex-wrap items-center gap-2 pb-3 text-[12px] text-muted-foreground">
        <span className="flex rounded-lg bg-foreground/[0.05] p-0.5">
          {TYPES.map(([type, icon]) => (
            <button
              key={type}
              type="button"
              aria-label={t(`chart.type.${type}`)}
              title={t(`chart.type.${type}`)}
              aria-pressed={spec.type === type}
              onClick={() => onChange({ ...spec, type })}
              className={`grid h-6 w-8 place-items-center rounded-md ${spec.type === type ? "bg-background text-foreground shadow-sm" : "hover:text-foreground"}`}
            >
              <span aria-hidden="true" className={`${icon} size-3.5`} />
            </button>
          ))}
        </span>
        <MotionSelect
          aria-label={t("chart.metric")}
          triggerClassName="h-7"
          value={spec.y === null ? "count" : `${spec.aggregate}:${spec.y}`}
          onValueChange={(value) => {
            const [aggregate, index] = value.split(":");
            onChange({ ...spec, aggregate: aggregate as Aggregate, y: index === undefined ? null : Number(index) });
          }}
          options={metricOptions}
        />
        <span>{t("chart.by")}</span>
        <MotionSelect
          aria-label={t("chart.axis")}
          triggerClassName="h-7"
          value={String(spec.x)}
          onValueChange={(value) => onChange({ ...spec, x: Number(value) })}
          options={columns.map((column, index) => ({ value: String(index), label: column.name }))}
        />
        {points.hidden > 0 ? <span>{t("chart.hidden", { count: points.hidden })}</span> : null}
      </div>
      <ChartCanvas type={spec.type} points={points} label={`${metric} · ${columns[spec.x]!.name}`} />
    </div>
  );
}
