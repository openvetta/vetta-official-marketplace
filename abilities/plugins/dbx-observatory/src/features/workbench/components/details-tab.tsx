import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type {
  ConnectionSummary,
  OverviewResponse,
} from "../../../../service/src/contract";
import { mergeLimitations } from "../../../shared/formatters/limitations";
import type { ConnectionDetailsState } from "../hooks/use-connection-details";
import { BlockingPanel } from "./blocking-panel";
import { CapacityPanel } from "./capacity-panel";
import { LimitationsPanel } from "./limitations-panel";
import { ReplicationPanel } from "./replication-panel";
import { SlowQueriesPanel } from "./slow-queries-panel";
import {
  BLOCKING_LIMITATION_CODES,
  CAPACITY_LIMITATION_CODES,
  REPLICATION_LIMITATION_CODES,
  SLOW_QUERY_LIMITATION_CODES,
} from "./limitation-notes";

interface DetailsTabProps {
  overview: OverviewResponse;
  connection: ConnectionSummary;
  details: ConnectionDetailsState;
}

export function DetailsTab({ overview, connection, details }: DetailsTabProps): ReactElement {
  const { t } = useTranslation();
  const limitations = mergeLimitations(
    overview.limitations[connection.id],
    details.slowQueries?.limitations,
    details.capacity?.limitations,
    details.blocking?.limitations,
  );
  const inlineLimitations = new Set<string>([
    ...SLOW_QUERY_LIMITATION_CODES,
    ...CAPACITY_LIMITATION_CODES,
    ...BLOCKING_LIMITATION_CODES,
    ...REPLICATION_LIMITATION_CODES,
  ]);
  const remainingLimitations = limitations.filter((item) => !inlineLimitations.has(item.code));
  return (
    <div className="flex flex-col gap-4">
      <SlowQueriesPanel
        connection={connection}
        data={details.slowQueries}
        loading={details.slowQueriesLoading}
        error={details.slowQueriesError}
        limitations={limitations}
      />
      <CapacityPanel
        connection={connection}
        data={details.capacity}
        loading={details.capacityLoading}
        error={details.capacityError}
        selectedDatabase={details.selectedDatabase}
        tableCapacity={details.tableCapacity}
        tablesLoading={details.tablesLoading}
        tablesError={details.tablesError}
        selectDatabase={details.selectDatabase}
        limitations={limitations}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <BlockingPanel
          connection={connection}
          data={details.blocking}
          loading={details.blockingLoading}
          error={details.blockingError}
          limitations={limitations}
        />
        <ReplicationPanel
          replication={overview.replication[connection.id]}
          limitations={limitations}
        />
      </div>
      {remainingLimitations.length > 0 ? <LimitationsPanel limitations={remainingLimitations} /> : null}
      <p className="sr-only">{t("details.srSummary", { name: connection.name })}</p>
    </div>
  );
}
