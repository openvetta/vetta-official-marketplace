import { useTranslation } from "@vetta-org/plugin-sdk";
import { AlertMarker } from "../../../../shared/components/alert-marker";
import type { ReactElement } from "react";
import type { MetricValues } from "../../../../../service/src/contract";
import {
  EMPTY_VALUE,
  formatInteger,
  isFiniteNumber,
} from "../../../../shared/formatters/metric-formatters";

export function ConnectionsBlock({ values, alert = false }: { values: MetricValues; alert?: boolean }): ReactElement {
  const { t, locale } = useTranslation();
  const used = values.connections_used;
  const max = values.connections_max;
  const pairText =
    !isFiniteNumber(used) && !isFiniteNumber(max)
      ? EMPTY_VALUE
      : `${formatInteger(used, locale)} / ${formatInteger(max, locale)}`;
  const ratio =
    isFiniteNumber(used) && isFiniteNumber(max) && max > 0
      ? Math.min(100, Math.max(0, (used / max) * 100))
      : null;

  const breakdown = [
    { key: "active", label: t("overview.sessionsActive"), value: values.sessions_active },
    { key: "idle", label: t("overview.sessionsIdle"), value: values.sessions_idle },
    { key: "idleInTx", label: t("overview.sessionsIdleInTx"), value: values.sessions_idle_in_tx },
  ];

  return (
    <section aria-label={t("overview.connections")} className="min-w-0">
      <h3 className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">{t("overview.connections")}{alert ? <AlertMarker /> : null}</h3>
      <p className="mt-1.5 text-[18px] font-semibold tracking-tight tabular-nums text-foreground">
        {pairText}
      </p>
      <p className="mt-0.5 text-[11px] text-muted-foreground">{t("overview.connectionsHint")}</p>
      {ratio !== null ? (
        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-foreground/[0.06]">
          <div className="h-full rounded-full bg-primary/80" style={{ width: `${ratio}%` }} />
        </div>
      ) : null}
      <dl className="mt-3 grid grid-cols-3 gap-2 text-[11px]">
        {breakdown.map((item) => (
          <div key={item.key} className="min-w-0">
            <dt className="truncate text-muted-foreground">{item.label}</dt>
            <dd className="mt-0.5 tabular-nums text-foreground/85">
              {formatInteger(item.value, locale)}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
