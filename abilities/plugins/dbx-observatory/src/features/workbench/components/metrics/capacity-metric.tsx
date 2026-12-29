import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import type { ReactElement } from "react";
import type {
  CapabilityLimitation,
  CapacityResponse,
  ConnectionSummary,
  MetricSample,
  ServiceFailure,
} from "../../../../../service/src/contract";
import type { ObservatoryApi } from "../../../../domain/observatory-client";
import {
  EMPTY_VALUE,
  TIME_RANGE_MS,
  formatBytes,
  formatInteger,
  isFiniteNumber,
} from "../../../../shared/formatters/metric-formatters";
import { failureText } from "../../../../shared/i18n/failure-copy";
import { SectionPanel } from "../../../../shared/components/section-panel";
import { useSeries } from "../../hooks/use-series";
import { LimitationNotes, CAPACITY_LIMITATION_CODES } from "../limitation-notes";

interface CapacityMetricProps {
  api: ObservatoryApi;
  connection: ConnectionSummary;
  sample: MetricSample | null;
  capacity: CapacityResponse | null;
  loading: boolean;
  error: ServiceFailure | null;
  limitations: readonly CapabilityLimitation[];
  anchor: number;
  alert?: boolean;
  onOpenDetails: () => void;
}

function growthOf(points: ReadonlyArray<{ value: number | null }>): number | null {
  const values = points
    .map((point) => point.value)
    .filter((value): value is number => isFiniteNumber(value));
  if (values.length < 2) return null;
  return values[values.length - 1] - values[0];
}

export function CapacityMetric({
  api,
  connection,
  sample,
  capacity,
  loading,
  error,
  limitations,
  anchor,
  alert = false,
  onOpenDetails,
}: CapacityMetricProps): ReactElement {
  const { t, locale } = useTranslation();
  const relevantLimitations = limitations.filter((item) =>
    (CAPACITY_LIMITATION_CODES as readonly string[]).includes(item.code),
  );
  const sizeBytes = sample?.values.total_size_bytes ?? capacity?.totalSizeBytes ?? null;
  const sizeText = formatBytes(sizeBytes, locale);
  const approx = connection.engine === "mysql" || connection.engine === "mariadb";
  const isApprox = approx && sizeText !== EMPTY_VALUE;

  const growthSeries = useSeries(api, {
    connectionId: connection.id,
    metric: "total_size_bytes",
    from: anchor - TIME_RANGE_MS["24h"],
    to: anchor,
  });
  const growthBytes = growthSeries.data ? growthOf(growthSeries.data.points) : null;
  const growthText =
    growthBytes === null
      ? EMPTY_VALUE
      : `${growthBytes > 0 ? "+" : ""}${formatBytes(growthBytes, locale)}`;

  const largestDatabase = [...(capacity?.databases ?? [])]
    .filter((entry) => entry.sizeBytes !== null)
    .sort((left, right) => (right.sizeBytes ?? 0) - (left.sizeBytes ?? 0))[0];

  const rows = [
    {
      key: "size",
      label: t("overview.totalSize"),
      value: isApprox ? t("overview.approxValue", { value: sizeText }) : sizeText,
    },
    { key: "growth", label: t("overview.growth24h"), value: growthText },
    {
      key: "largestDatabase",
      label: t("overview.largestDatabase"),
      value: largestDatabase
        ? `${largestDatabase.database} · ${formatBytes(largestDatabase.sizeBytes, locale)}`
        : EMPTY_VALUE,
    },
  ];

  return (
    <SectionPanel
      title={t("overview.capacity")}
      alert={alert}
      action={
        <Button type="button" variant="link" size="xs" onClick={onOpenDetails}>
          {t("overview.openDetails")}
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        {relevantLimitations.length > 0 ? (
          <LimitationNotes limitations={relevantLimitations} />
        ) : null}
        {loading && !capacity ? (
          <p className="text-[12px] text-muted-foreground">{t("common.loading")}</p>
        ) : error && !capacity ? (
          <p className="text-[12px] text-muted-foreground">{failureText(error.code, t)}</p>
        ) : (
          <dl className="flex flex-col gap-2">
            {rows.map((row) => (
              <div key={row.key} className="flex items-baseline justify-between gap-4 text-[12px]">
                <dt className="shrink-0 text-muted-foreground">{row.label}</dt>
                <dd className="min-w-0 truncate text-right tabular-nums text-foreground/85">
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>
        )}
        {isApprox ? (
          <p className="text-[11px] leading-relaxed text-muted-foreground/80">
            {t("overview.mysqlEstimateNote")}
          </p>
        ) : null}
        {capacity && capacity.databases.length > 0 ? (
          <p className="text-[11px] text-muted-foreground">
            {t("overview.databaseCount", {
              count: formatInteger(capacity.databases.length, locale),
            })}
          </p>
        ) : null}
      </div>
    </SectionPanel>
  );
}
