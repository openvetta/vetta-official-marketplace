import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import type { ReactElement } from "react";
import type { ConnectionSummary } from "../../../../service/src/contract";
import { connectionTypeLabel } from "../../../shared/formatters/connection-format";
import { formatTimeUntil } from "../../../shared/formatters/metric-formatters";
import { failureText } from "../../../shared/i18n/failure-copy";
import { StatePanel } from "../../../shared/components/state-panel";

export type ConnectionStateKind = "off" | "unsupported" | "denied" | "failed" | "firstSample";

interface ConnectionStatePanelProps {
  kind: ConnectionStateKind;
  connection: ConnectionSummary;
  samplingNow: boolean;
  now: number;
  nextRoundAt: number | null;
  onSampleNow: () => void;
  onEnable: () => void;
  onRefreshConnections: () => void;
}

export function ConnectionStatePanel({
  kind,
  connection,
  samplingNow,
  now,
  nextRoundAt,
  onSampleNow,
  onEnable,
  onRefreshConnections,
}: ConnectionStatePanelProps): ReactElement {
  const { t } = useTranslation();

  const sampleButton = (
    <Button
      type="button"
      variant="primary"
      size="sm"
      disabled={samplingNow}
      onClick={onSampleNow}
    >
      {samplingNow ? t("header.sampling") : t("header.sampleNow")}
    </Button>
  );

  const refreshButton = (
    <Button type="button" variant="secondary" size="sm" onClick={onRefreshConnections}>
      <span aria-hidden="true" className="icon-[solar--refresh-linear] size-3.5" />
      {t("header.refreshConnections")}
    </Button>
  );

  switch (kind) {
    case "off":
      return (
        <StatePanel
          icon="icon-[solar--database-linear]"
          title={t("state.connectionOff.title", { name: connection.name })}
          description={t("state.connectionOff.desc")}
          action={
            <Button type="button" variant="primary" size="sm" onClick={onEnable}>
              {t("state.connectionOff.action")}
            </Button>
          }
        />
      );
    case "unsupported":
      return (
        <StatePanel
          icon="icon-[solar--shield-warning-linear]"
          title={t("state.unsupported.title", {
            name: connection.name,
            type: connectionTypeLabel(connection),
          })}
          description={t("state.unsupported.desc")}
          footnote={t("rail.unsupportedReason", { type: connectionTypeLabel(connection) })}
        />
      );
    case "denied":
      return (
        <StatePanel
          icon="icon-[solar--shield-warning-linear]"
          title={t("state.connectionDenied.title", { name: connection.name })}
          description={t("state.connectionDenied.desc")}
          action={
            <>
              {refreshButton}
              {sampleButton}
            </>
          }
        />
      );
    case "failed":
      return (
        <StatePanel
          tone="error"
          icon="icon-[solar--danger-circle-linear]"
          title={t("state.connectionFailed.title", { name: connection.name })}
          description={
            connection.lastError
              ? `${failureText(connection.lastError.code, t)} ${t("state.connectionFailed.desc")}`
              : t("state.connectionFailed.desc")
          }
          action={
            <>
              {refreshButton}
              {sampleButton}
            </>
          }
        />
      );
    case "firstSample":
      return (
        <StatePanel
          icon="icon-[solar--refresh-circle-linear]"
          title={t("state.firstSample.title", { name: connection.name })}
          description={t("state.firstSample.desc")}
          footnote={
            nextRoundAt
              ? t("state.firstSample.nextRound", { time: formatTimeUntil(nextRoundAt, now, t) })
              : undefined
          }
          action={sampleButton}
        />
      );
  }
}
