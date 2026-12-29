import type { ReactElement } from "react";
import {
  connectionSettings,
  emptyMetricValues,
  type ConnectionSummary,
  type ObservatorySettings,
  type OverviewResponse,
} from "../../../../service/src/contract";
import type { ObservatoryApi } from "../../../domain/observatory-client";
import { mergeLimitations } from "../../../shared/formatters/limitations";
import type { ConnectionDetailsState } from "../hooks/use-connection-details";
import { ConnectionAlertBanner } from "./connection-alert-banner";
import { alertMetricGroup } from "./alert-mapping";
import { ConnectionOverviewHeader } from "./connection-overview-header";
import { LimitationsPanel } from "./limitations-panel";
import { CapacityMetric } from "./metrics/capacity-metric";
import { SlowQueriesMetric } from "./metrics/slow-queries-metric";
import { VitalsPanel } from "./metrics/vitals-panel";
import { TrendPanel } from "./trend-panel";
import {
  CAPACITY_LIMITATION_CODES,
  SLOW_QUERY_LIMITATION_CODES,
} from "./limitation-notes";

interface OverviewTabProps {
  api: ObservatoryApi;
  overview: OverviewResponse;
  connection: ConnectionSummary;
  settings: ObservatorySettings;
  details: ConnectionDetailsState;
  now: number;
  onOpenDetails: () => void;
}

export function OverviewTab({
  api,
  overview,
  connection,
  settings,
  details,
  now,
  onOpenDetails,
}: OverviewTabProps): ReactElement {
  const sample = overview.latestSamples[connection.id] ?? null;
  const values = sample?.values ?? emptyMetricValues();
  const environment = connectionSettings(settings, connection.id).environment;
  const limitations = mergeLimitations(
    overview.limitations[connection.id],
    details.slowQueries?.limitations,
    details.capacity?.limitations,
    details.blocking?.limitations,
  );
  const activeAlerts = overview.alerts.filter(
    (alert) => alert.state === "firing" && alert.connectionId === connection.id,
  );
  const alertGroups = new Set(activeAlerts.map((alert) => alertMetricGroup(alert.rule)));
  const inlineLimitations = new Set<string>([
    ...SLOW_QUERY_LIMITATION_CODES,
    ...CAPACITY_LIMITATION_CODES,
  ]);
  const remainingLimitations = limitations.filter((item) => !inlineLimitations.has(item.code));

  return (
    <div className="flex flex-col gap-5">
      <ConnectionOverviewHeader connection={connection} environment={environment} />
      <ConnectionAlertBanner alerts={activeAlerts} />
      <VitalsPanel
        connection={connection}
        values={values}
        sample={sample}
        now={now}
        alertGroups={alertGroups}
        onOpenDetails={onOpenDetails}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <SlowQueriesMetric
          data={details.slowQueries}
          loading={details.slowQueriesLoading}
          error={details.slowQueriesError}
          limitations={limitations}
          sample={sample}
          alert={alertGroups.has("slowQueries")}
          onOpenDetails={onOpenDetails}
        />
        <CapacityMetric
          api={api}
          connection={connection}
          sample={sample}
          capacity={details.capacity}
          loading={details.capacityLoading}
          error={details.capacityError}
          limitations={limitations}
          anchor={overview.generatedAt}
          alert={alertGroups.has("capacity")}
          onOpenDetails={onOpenDetails}
        />
      </div>
      <TrendPanel
        api={api}
        connection={connection}
        anchor={overview.generatedAt}
        enabled={sample !== null}
      />
      <LimitationsPanel limitations={remainingLimitations} />
    </div>
  );
}
