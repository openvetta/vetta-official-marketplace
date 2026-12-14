import { useTranslation } from "@vetta-org/plugin-sdk";
import { type ReactElement } from "react";
import type { ProxyActivity } from "../../../domain/proxy-activity";
import { formatTokenCount } from "../../../shared/formatters/token-count";

/** The proxy's running totals, as plain numbers with no frames around them. */
export function ActivityTotals({ activity }: { activity: ProxyActivity }): ReactElement {
  const { t } = useTranslation();
  const totals = [
    { key: "sessions", value: String(activity.sessions) },
    { key: "requests", value: String(activity.requests) },
    { key: "compressions", value: String(activity.compressions) },
    { key: "sent", value: formatTokenCount(activity.sentTokens) },
    { key: "saved", value: formatTokenCount(activity.savedTokens) }
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-5">
      {totals.map(({ key, value }) => (
        <div key={key} className="flex flex-col-reverse">
          <dt className="mt-1 text-xs text-muted-foreground">{t(`activity.total.${key}`)}</dt>
          <dd className="text-2xl font-semibold tabular-nums text-foreground">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
