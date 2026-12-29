import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import type { ReactElement } from "react";
import type {
  CapabilityLimitation,
  MetricSample,
  ServiceFailure,
  SlowQueriesResponse,
} from "../../../../../service/src/contract";
import {
  formatDateTime,
  formatInteger,
  formatMs,
} from "../../../../shared/formatters/metric-formatters";
import { failureText } from "../../../../shared/i18n/failure-copy";
import { SectionPanel } from "../../../../shared/components/section-panel";
import { LimitationNotes, SLOW_QUERY_LIMITATION_CODES } from "../limitation-notes";
import { topSlowQueries } from "../slow-query-sort";

interface SlowQueriesMetricProps {
  data: SlowQueriesResponse | null;
  loading: boolean;
  error: ServiceFailure | null;
  limitations: readonly CapabilityLimitation[];
  sample: MetricSample | null;
  alert?: boolean;
  onOpenDetails: () => void;
}

export function SlowQueriesMetric({
  data,
  loading,
  error,
  limitations,
  sample,
  alert = false,
  onOpenDetails,
}: SlowQueriesMetricProps): ReactElement {
  const { t, locale } = useTranslation();
  const relevantLimitations = limitations.filter((item) =>
    (SLOW_QUERY_LIMITATION_CODES as readonly string[]).includes(item.code),
  );
  const entries = data?.entries ? topSlowQueries(data.entries, 5) : [];

  return (
    <SectionPanel
      title={t("overview.slowQueries")}
      alert={alert}
      action={
        <Button type="button" variant="link" size="xs" onClick={onOpenDetails}>
          {t("overview.openDetails")}
        </Button>
      }
    >
      {loading && !data ? (
        <p className="text-[12px] text-muted-foreground">{t("common.loading")}</p>
      ) : error && !data ? (
        <p className="text-[12px] text-muted-foreground">{failureText(error.code, t)}</p>
      ) : (
        <div className="flex flex-col gap-3">
          {relevantLimitations.length > 0 ? (
            <LimitationNotes limitations={relevantLimitations} />
          ) : null}
          {relevantLimitations.length > 0 && data?.capturedAt != null && entries.length > 0 ? (
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {t("overview.slowQueriesStale", {
                time: formatDateTime(data.capturedAt, locale),
              })}
            </p>
          ) : null}
          {entries.length === 0 ? (
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              {relevantLimitations.length > 0
                ? ""
                : data?.capturedAt == null
                  ? t("overview.slowQueriesPending")
                  : t("overview.slowQueriesEmpty")}
            </p>
          ) : (
            <ol className="flex flex-col gap-2.5">
              {entries.map((entry) => (
                <li key={`${entry.queryId ?? entry.template}-${entry.capturedAt}`} className="min-w-0">
                  <div className="flex items-start justify-between gap-3">
                    <span className="min-w-0 whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-foreground/85">
                      {entry.template}
                    </span>
                    <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                      {formatMs(entry.totalMs, locale)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[10px] text-muted-foreground/80">
                    {entry.database ? `${entry.database} · ` : ""}
                    {t("overview.slowQueriesCalls", {
                      count: entry.calls === null ? "—" : formatInteger(entry.calls, locale),
                    })}
                  </p>
                </li>
              ))}
            </ol>
          )}
          {entries.length === 0 && sample === null ? (
            <p className="text-[11px] text-muted-foreground">{t("overview.slowQueriesPending")}</p>
          ) : null}
        </div>
      )}
    </SectionPanel>
  );
}
