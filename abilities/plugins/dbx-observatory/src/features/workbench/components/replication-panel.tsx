import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type {
  CapabilityLimitation,
  ReplicationStatus,
} from "../../../../service/src/contract";
import { formatSeconds } from "../../../shared/formatters/metric-formatters";
import { SectionPanel } from "../../../shared/components/section-panel";
import { LimitationNotes, REPLICATION_LIMITATION_CODES } from "./limitation-notes";

const REPLICATION_STATES = [
  "not_configured",
  "replicating",
  "stopped",
  "standby",
  "unknown",
] as const;

interface ReplicationPanelProps {
  replication: ReplicationStatus | undefined;
  limitations: readonly CapabilityLimitation[];
}

export function ReplicationPanel({
  replication,
  limitations,
}: ReplicationPanelProps): ReactElement {
  const { t, locale } = useTranslation();
  const relevantLimitations = limitations.filter((item) =>
    (REPLICATION_LIMITATION_CODES as readonly string[]).includes(item.code),
  );
  const state =
    replication && (REPLICATION_STATES as readonly string[]).includes(replication.state)
      ? replication.state
      : "unknown";

  return (
    <SectionPanel title={t("details.replication.title")}>
      <div className="flex flex-col gap-3">
        {relevantLimitations.length > 0 ? (
          <LimitationNotes limitations={relevantLimitations} />
        ) : null}
        <dl className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-4 text-[12px]">
            <dt className="text-muted-foreground">{t("details.replication.stateLabel")}</dt>
            <dd className="text-foreground/85">{t(`details.replication.state.${state}`)}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-4 text-[12px]">
            <dt className="text-muted-foreground">{t("details.replication.lagLabel")}</dt>
            <dd className="tabular-nums text-foreground/85">
              {replication?.lagSec === null || replication?.lagSec === undefined
                ? "—"
                : formatSeconds(replication.lagSec, locale)}
            </dd>
          </div>
        </dl>
      </div>
    </SectionPanel>
  );
}
