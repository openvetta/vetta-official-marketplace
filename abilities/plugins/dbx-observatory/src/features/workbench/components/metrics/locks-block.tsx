import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import { AlertMarker } from "../../../../shared/components/alert-marker";
import type { ReactElement } from "react";
import type { MetricValues } from "../../../../../service/src/contract";
import {
  formatInteger,
  formatSeconds,
} from "../../../../shared/formatters/metric-formatters";

interface LocksBlockProps {
  values: MetricValues;
  onOpenDetails: () => void;
  alert?: boolean;
}

export function LocksBlock({ values, onOpenDetails, alert = false }: LocksBlockProps): ReactElement {
  const { t, locale } = useTranslation();
  const rows = [
    { key: "waiters", label: t("overview.lockWaiters"), value: formatInteger(values.lock_waiters, locale) },
    { key: "deadlocks", label: t("overview.deadlocks"), value: formatInteger(values.deadlocks_delta, locale) },
    {
      key: "longestTx",
      label: t("overview.longestTx"),
      value: formatSeconds(values.longest_tx_sec, locale),
    },
  ];
  return (
    <section aria-label={t("overview.locks")} className="min-w-0">
      <h3 className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">{t("overview.locks")}{alert ? <AlertMarker /> : null}</h3>
      <dl className="mt-1.5 flex flex-col gap-1.5">
        {rows.map((row) => (
          <div key={row.key} className="flex items-baseline justify-between gap-3 text-[12px]">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="tabular-nums text-foreground/85">{row.value}</dd>
          </div>
        ))}
      </dl>
      <Button type="button" variant="link" size="xs" className="mt-1 px-0" onClick={onOpenDetails}>
        {t("overview.openBlocking")}
      </Button>
    </section>
  );
}
