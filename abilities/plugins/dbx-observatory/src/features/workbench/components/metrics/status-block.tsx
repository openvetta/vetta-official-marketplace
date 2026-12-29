import { useTranslation } from "@vetta-org/plugin-sdk";
import { AlertMarker } from "../../../../shared/components/alert-marker";
import type { ReactElement } from "react";
import type {
  ConnectionStatus,
  ConnectionSummary,
  MetricSample,
  MetricValues,
} from "../../../../../service/src/contract";
import { formatMs, formatTimeAgo } from "../../../../shared/formatters/metric-formatters";
import { failureText } from "../../../../shared/i18n/failure-copy";
import { StatusDot, type StatusTone } from "../../../../shared/components/status-dot";

const STATUS_META: Record<ConnectionStatus, { key: string; tone: StatusTone }> = {
  connected: { key: "rail.status.connected", tone: "ok" },
  error: { key: "rail.status.error", tone: "error" },
  unknown: { key: "rail.status.unknown", tone: "active" },
  disabled: { key: "rail.status.disabled", tone: "muted" },
  unsupported: { key: "rail.status.unsupported", tone: "muted" },
};

interface StatusBlockProps {
  connection: ConnectionSummary;
  values: MetricValues;
  sample: MetricSample | null;
  now: number;
  alert?: boolean;
}

export function StatusBlock({ connection, values, sample, now, alert = false }: StatusBlockProps): ReactElement {
  const { t, locale } = useTranslation();
  const meta = STATUS_META[connection.status] ?? STATUS_META.unknown;
  return (
    <section aria-label={t("overview.statusResponse")} className="min-w-0 md:col-span-2">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
            {t("overview.statusResponse")}
            {alert ? <AlertMarker /> : null}
          </h3>
          <p className="mt-1.5 flex items-baseline gap-2">
            <span className="text-[24px] font-semibold tracking-tight tabular-nums text-foreground">
              {formatMs(values.response_ms, locale)}
            </span>
            <span className="text-[11px] text-muted-foreground">{t("overview.responseTime")}</span>
          </p>
        </div>
        <div className="flex flex-col items-start gap-1 sm:items-end">
          <span
            className={`flex items-center gap-1.5 text-[12px] ${
              connection.status === "error" ? "text-destructive" : "text-foreground/85"
            }`}
          >
            <StatusDot tone={meta.tone} />
            {t(meta.key)}
          </span>
          <span className="text-[11px] text-muted-foreground">
            {sample
              ? t("overview.lastSample", { time: formatTimeAgo(sample.timestamp, now, t) })
              : t("overview.neverSampled")}
          </span>
        </div>
      </div>
      {connection.status === "error" && connection.lastError ? (
        <p className="mt-2 text-[11px] leading-relaxed text-destructive">
          {failureText(connection.lastError.code, t)}
        </p>
      ) : null}
    </section>
  );
}
