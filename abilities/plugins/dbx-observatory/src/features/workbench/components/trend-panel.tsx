import { useTranslation } from "@vetta-org/plugin-sdk";
import { MotionSelect, SegmentedControl } from "@vetta-org/theme-ui/plugin-ui";
import { useState, type ReactElement } from "react";
import {
  METRIC_KEYS,
  type ConnectionSummary,
  type MetricKey,
} from "../../../../service/src/contract";
import type { ObservatoryApi } from "../../../domain/observatory-client";
import { TIME_RANGES, TIME_RANGE_MS, type TimeRangeKey } from "../../../shared/formatters/metric-formatters";
import { SectionPanel } from "../../../shared/components/section-panel";
import { useSeries } from "../hooks/use-series";
import { TrendChart } from "./trend-chart";

interface TrendPanelProps {
  api: ObservatoryApi;
  connection: ConnectionSummary;
  anchor: number;
  enabled: boolean;
}

export function TrendPanel({ api, connection, anchor, enabled }: TrendPanelProps): ReactElement {
  const { t } = useTranslation();
  const [range, setRange] = useState<TimeRangeKey>("1h");
  const [metric, setMetric] = useState<MetricKey>("response_ms");

  const query =
    enabled && connection.supported
      ? {
          connectionId: connection.id,
          metric,
          from: anchor - TIME_RANGE_MS[range],
          to: anchor,
        }
      : null;
  const { data, loading, error } = useSeries(api, query);

  return (
    <SectionPanel
      title={t("trend.title")}
      description={t("trend.description")}
      action={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <SegmentedControl<TimeRangeKey>
            items={TIME_RANGES.map((key) => ({ key, label: t(`trend.range.${key}`) }))}
            value={range}
            onChange={setRange}
          />
          <MotionSelect
            aria-label={t("trend.metricLabel")}
            triggerClassName="h-7 w-[11rem] max-w-full"
            value={metric}
            onValueChange={(value) => setMetric(value as MetricKey)}
            options={METRIC_KEYS.map((key) => ({ value: key, label: t(`metric.${key}`) }))}
          />
        </div>
      }
    >
      <TrendChart series={data} metric={metric} range={range} loading={loading} error={error} />
    </SectionPanel>
  );
}
