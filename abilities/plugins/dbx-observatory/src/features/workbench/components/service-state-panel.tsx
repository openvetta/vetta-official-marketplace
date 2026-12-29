import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import type { ReactElement } from "react";
import { StatePanel } from "../../../shared/components/state-panel";

export type ServiceStateKind =
  | "starting"
  | "startFailed"
  | "loadFailed"
  | "dbxStarting"
  | "dbxMissing"
  | "dbxDenied"
  | "dbxError"
  | "readingConnections"
  | "connectionsFailed"
  | "noConnections"
  | "allDisabled";

interface ServiceStatePanelProps {
  kind: ServiceStateKind;
  detail?: string;
  busy?: boolean;
  onRetry?: () => void;
  onRefreshConnections?: () => void;
  onOpenSettings?: () => void;
}

export function ServiceStatePanel({
  kind,
  detail,
  busy = false,
  onRetry,
  onRefreshConnections,
  onOpenSettings,
}: ServiceStatePanelProps): ReactElement {
  const { t } = useTranslation();

  const refreshButton = onRefreshConnections ? (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      disabled={busy}
      onClick={onRefreshConnections}
    >
      <span aria-hidden="true" className="icon-[solar--refresh-linear] size-3.5" />
      {t("header.refreshConnections")}
    </Button>
  ) : null;

  switch (kind) {
    case "starting":
      return (
        <StatePanel
          icon="icon-[solar--refresh-circle-linear]"
          title={t("state.starting.title")}
          description={t("state.starting.desc")}
        />
      );
    case "dbxStarting":
      return (
        <StatePanel
          icon="icon-[solar--refresh-circle-linear]"
          title={t("state.dbxStarting.title")}
          description={t("state.dbxStarting.desc")}
        />
      );
    case "startFailed":
      return (
        <StatePanel
          tone="error"
          icon="icon-[solar--danger-circle-linear]"
          title={t("state.startFailed.title")}
          description={t("state.startFailed.desc")}
          action={
            onRetry ? (
              <Button type="button" variant="primary" size="sm" onClick={onRetry}>
                {t("common.retry")}
              </Button>
            ) : null
          }
        />
      );
    case "loadFailed":
      return (
        <StatePanel
          tone="error"
          icon="icon-[solar--danger-circle-linear]"
          title={t("state.loadFailed.title")}
          description={detail ?? t("state.loadFailed.desc")}
          action={
            onRetry ? (
              <Button type="button" variant="primary" size="sm" onClick={onRetry}>
                {t("common.retry")}
              </Button>
            ) : null
          }
        />
      );
    case "dbxMissing":
      return (
        <StatePanel
          icon="icon-[solar--database-linear]"
          title={t("state.dbxMissing.title")}
          description={t("state.dbxMissing.desc")}
          steps={[
            t("state.dbxMissing.step1"),
            t("state.dbxMissing.step2"),
            t("state.dbxMissing.step3"),
          ]}
          action={
            <>
              {refreshButton}
              {onOpenSettings ? (
                <Button type="button" variant="ghost" size="sm" onClick={onOpenSettings}>
                  {t("state.dbxMissing.openSettings")}
                </Button>
              ) : null}
            </>
          }
        />
      );
    case "dbxDenied":
      return (
        <StatePanel
          icon="icon-[solar--shield-warning-linear]"
          title={t("state.denied.title")}
          description={t("state.denied.desc")}
          action={
            <>
              {refreshButton}
              {onOpenSettings ? (
                <Button type="button" variant="ghost" size="sm" onClick={onOpenSettings}>
                  {t("state.dbxMissing.openSettings")}
                </Button>
              ) : null}
            </>
          }
        />
      );
    case "dbxError":
      return (
        <StatePanel
          icon="icon-[solar--shield-warning-linear]"
          title={t("state.dbxError.title")}
          description={t("state.dbxError.desc")}
          action={refreshButton}
        />
      );
    case "readingConnections":
      return (
        <StatePanel
          icon="icon-[solar--refresh-circle-linear] animate-spin"
          title={t("state.readingConnections.title")}
          description={t("state.readingConnections.desc")}
        />
      );
    case "connectionsFailed":
      return (
        <StatePanel
          tone="error"
          icon="icon-[solar--danger-circle-linear]"
          title={t("state.connectionsFailed.title")}
          description={
            detail
              ? `${detail} ${t("state.connectionsFailed.desc")}`
              : t("state.connectionsFailed.desc")
          }
          action={
            onRefreshConnections ? (
              <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={onRefreshConnections}>
                <span aria-hidden="true" className="icon-[solar--refresh-linear] size-3.5" />
                {t("header.refreshConnections")}
              </Button>
            ) : null
          }
        />
      );
    case "noConnections":
      return (
        <StatePanel
          icon="icon-[solar--database-linear]"
          title={t("state.noConnections.title")}
          description={t("state.noConnections.desc")}
          action={refreshButton}
        />
      );
    case "allDisabled":
      return (
        <StatePanel
          icon="icon-[solar--database-linear]"
          title={t("state.allDisabled.title")}
          description={t("state.allDisabled.desc")}
        />
      );
  }
}
