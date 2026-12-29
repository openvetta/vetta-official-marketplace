import { useTranslation } from "@vetta-org/plugin-sdk";
import { AlertMarker } from "../../../../shared/components/alert-marker";
import type { ReactElement } from "react";
import type {
  ConnectionSummary,
  MetricSample,
  MetricValues,
} from "../../../../../service/src/contract";
import {
  formatDecimal,
  formatRatioPercent,
  isFiniteNumber,
} from "../../../../shared/formatters/metric-formatters";

interface ThroughputBlockProps {
  connection: ConnectionSummary;
  values: MetricValues;
  sample: MetricSample | null;
  alert?: boolean;
}

export function ThroughputBlock({ connection, values, sample, alert = false }: ThroughputBlockProps): ReactElement {
  const { t, locale } = useTranslation();
  const ratesPending =
    sample !== null &&
    !isFiniteNumber(values.tps) &&
    !isFiniteNumber(values.qps) &&
    !isFiniteNumber(values.rollback_ratio);
  const mysqlFamily = connection.engine === "mysql" || connection.engine === "mariadb";

  const items = [
    { key: "tps", label: t("overview.tps"), value: formatDecimal(values.tps, locale, 1) },
    { key: "qps", label: t("overview.qps"), value: formatDecimal(values.qps, locale, 1) },
    {
      key: "rollback",
      label: t("overview.rollbackRatio"),
      value: formatRatioPercent(values.rollback_ratio, locale),
    },
  ];

  return (
    <section aria-label={t("overview.throughput")} className="min-w-0">
      <h3 className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">{t("overview.throughput")}{alert ? <AlertMarker /> : null}</h3>
      <dl className="mt-1.5 grid grid-cols-3 gap-3">
        {items.map((item) => (
          <div key={item.key} className="min-w-0">
            <dt className="truncate text-[11px] text-muted-foreground">{item.label}</dt>
            <dd className="mt-0.5 text-[18px] font-semibold tracking-tight tabular-nums text-foreground">
              {item.value}
            </dd>
          </div>
        ))}
      </dl>
      {ratesPending ? (
        <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
          {t("overview.ratesPending")}
        </p>
      ) : null}
      {mysqlFamily ? (
        <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground/80">
          {t("overview.tpsMysqlNote")}
        </p>
      ) : null}
    </section>
  );
}
