import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type {
  ConnectionSummary,
  MetricSample,
  MetricValues,
} from "../../../../../service/src/contract";
import { StatusBlock } from "./status-block";
import { ConnectionsBlock } from "./connections-block";
import { ThroughputBlock } from "./throughput-block";
import { CacheHitBlock } from "./cache-hit-block";
import { LocksBlock } from "./locks-block";
import type { AlertMetricGroup } from "../alert-mapping";

interface VitalsPanelProps {
  connection: ConnectionSummary;
  values: MetricValues;
  sample: MetricSample | null;
  now: number;
  alertGroups: ReadonlySet<AlertMetricGroup>;
  onOpenDetails: () => void;
}

/** The first five overview answers share one surface instead of a row of identical stat cards. */
export function VitalsPanel({
  connection,
  values,
  sample,
  now,
  alertGroups,
  onOpenDetails,
}: VitalsPanelProps): ReactElement {
  const { t } = useTranslation();
  return (
    <section aria-label={t("overview.vitalsTitle")} className="rounded-2xl bg-card p-5 sm:p-6">
      <div className="grid gap-x-8 gap-y-6 md:grid-cols-2">
        <StatusBlock connection={connection} values={values} sample={sample} now={now} alert={alertGroups.has("status")} />
        <ConnectionsBlock values={values} alert={alertGroups.has("connections")} />
        <ThroughputBlock connection={connection} values={values} sample={sample} alert={alertGroups.has("throughput")} />
        <CacheHitBlock values={values} alert={alertGroups.has("cache")} />
        <LocksBlock values={values} onOpenDetails={onOpenDetails} alert={alertGroups.has("locks")} />
      </div>
    </section>
  );
}
