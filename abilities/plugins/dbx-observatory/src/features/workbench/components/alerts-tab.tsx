import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type {
  AlertEntry,
  AlertSeverity,
  ConnectionSummary,
} from "../../../../service/src/contract";
import {
  connectionAddress,
  connectionTypeLabel,
} from "../../../shared/formatters/connection-format";
import { formatDateTime } from "../../../shared/formatters/metric-formatters";
import { alertCopy } from "../../../shared/i18n/alert-copy";
import { SectionPanel } from "../../../shared/components/section-panel";

interface AlertsTabProps {
  alerts: readonly AlertEntry[];
  connections: readonly ConnectionSummary[];
}

const SEVERITY_ORDER: Record<AlertSeverity, number> = { critical: 0, warning: 1, info: 2 };

function severityDot(severity: AlertSeverity): string {
  if (severity === "critical") return "bg-destructive";
  if (severity === "warning") return "bg-primary";
  return "bg-muted-foreground/50";
}

export function AlertsTab({ alerts, connections }: AlertsTabProps): ReactElement {
  const { t, locale } = useTranslation();
  const connectionById = new Map(connections.map((connection) => [connection.id, connection]));

  const firing = alerts
    .filter((alert) => alert.state === "firing")
    .sort(
      (left, right) =>
        SEVERITY_ORDER[left.severity] - SEVERITY_ORDER[right.severity] ||
        right.updatedAt - left.updatedAt,
    );
  const resolved = alerts
    .filter((alert) => alert.state === "resolved")
    .sort((left, right) => (right.resolvedAt ?? 0) - (left.resolvedAt ?? 0))
    .slice(0, 10);

  const renderAlert = (alert: AlertEntry): ReactElement => {
    const connection = connectionById.get(alert.connectionId);
    const copy = alertCopy(alert, t, locale);
    const connectionLine = connection
      ? `${connection.name} · ${connectionTypeLabel(connection)} · ${connectionAddress(connection)}`
      : t("alerts.unknownConnection");
    return (
      <li key={alert.id} className="rounded-xl bg-card px-4 py-3.5">
        <div className="flex items-start gap-2.5">
          <span
            aria-hidden="true"
            className={`mt-[6px] size-1.5 shrink-0 rounded-full ${severityDot(alert.severity)}`}
          />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <p className="text-[13px] font-medium text-foreground">{copy.title}</p>
              <p className="text-[11px] text-muted-foreground">
                {alert.state === "resolved" && alert.resolvedAt
                  ? t("alerts.recoveredAt", { time: formatDateTime(alert.resolvedAt, locale) })
                  : t("alerts.since", { time: formatDateTime(alert.triggeredAt, locale) })}
              </p>
            </div>
            <p className="text-[12px] leading-relaxed text-foreground/80">{copy.detail}</p>
            <p className="truncate text-[11px] text-muted-foreground">{connectionLine}</p>
          </div>
        </div>
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <SectionPanel title={t("alerts.firing")}>
        {firing.length === 0 ? (
          <div className="space-y-1.5">
            <p className="text-[12px] text-foreground/85">{t("alerts.emptyTitle")}</p>
            <p className="text-[12px] leading-relaxed text-muted-foreground">{t("alerts.emptyDesc")}</p>
          </div>
        ) : (
          <ul className="flex flex-col gap-2">{firing.map(renderAlert)}</ul>
        )}
      </SectionPanel>

      {resolved.length > 0 ? (
        <SectionPanel title={t("alerts.resolved")}>
          <ul className="flex flex-col gap-2">{resolved.map(renderAlert)}</ul>
        </SectionPanel>
      ) : null}

      <p className="px-1 text-[11px] leading-relaxed text-muted-foreground">{t("alerts.devNote")}</p>
    </div>
  );
}
