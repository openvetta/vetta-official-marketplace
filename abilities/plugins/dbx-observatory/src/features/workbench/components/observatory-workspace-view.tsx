import { useTranslation, type PluginWorkspaceViewProps } from "@vetta-org/plugin-sdk";
import { SegmentedControl } from "@vetta-org/theme-ui/plugin-ui";
import { Button } from "@vetta-org/ui";
import { useCallback, useEffect, useState, type ReactElement } from "react";
import {
  connectionSettings,
  type ConnectionSummary,
  type OverviewResponse,
  type SettingsResponse,
} from "../../../../service/src/contract";
import { failureText } from "../../../shared/i18n/failure-copy";
import { useConnectionDetails } from "../hooks/use-connection-details";
import {
  settingsOf,
  useObservatoryWorkbench,
} from "../hooks/use-observatory-workbench";
import type { ObservatoryApi } from "../../../domain/observatory-client";
import type { ObservatoryHost } from "../services/observatory-host";
import { AlertsTab } from "./alerts-tab";
import { ConnectionRail } from "./connection-rail";
import { ConnectionStatePanel } from "./connection-state-panel";
import { DetailsTab } from "./details-tab";
import { OverviewTab } from "./overview-tab";
import { ServiceStatePanel, type ServiceStateKind } from "./service-state-panel";
import { SettingsTab } from "./settings-tab";

const TABS = ["overview", "details", "alerts", "settings"] as const;
type Tab = (typeof TABS)[number];

function isTab(value: string | undefined): value is Tab {
  return value !== undefined && (TABS as readonly string[]).includes(value);
}

export interface ObservatoryWorkspaceViewProps extends PluginWorkspaceViewProps {
  api: ObservatoryApi;
  start?: () => Promise<unknown>;
  host: ObservatoryHost;
}

function isEnabled(
  connection: ConnectionSummary,
  settingsResponse: SettingsResponse | null,
): boolean {
  return settingsResponse
    ? connectionSettings(settingsResponse.settings, connection.id).enabled
    : connection.enabled;
}

function pickSelected(
  connections: readonly ConnectionSummary[],
  selectedId: string | null,
  overview: OverviewResponse | null,
  settingsResponse: SettingsResponse | null,
): ConnectionSummary | null {
  if (connections.length === 0) return null;
  const explicit = selectedId ? connections.find((connection) => connection.id === selectedId) : undefined;
  if (explicit) return explicit;
  const supported = connections.filter((connection) => connection.supported);
  const firingIds = new Set(
    (overview?.alerts ?? []).filter((alert) => alert.state === "firing").map((alert) => alert.connectionId),
  );
  const withAlert = supported.find((connection) => firingIds.has(connection.id));
  if (withAlert) return withAlert;
  const failed = supported.find((connection) => connection.status === "error");
  if (failed) return failed;
  const enabledWithSample = supported.find(
    (connection) =>
      isEnabled(connection, settingsResponse) &&
      overview?.latestSamples[connection.id] != null,
  );
  if (enabledWithSample) return enabledWithSample;
  const enabled = supported.find((connection) => isEnabled(connection, settingsResponse));
  if (enabled) return enabled;
  return supported[0] ?? connections[0] ?? null;
}

function dbxProblemOf(overview: OverviewResponse): ServiceStateKind | null {
  const { dbxMcp } = overview;
  const errorCode = dbxMcp.lastError?.code;
  if (dbxMcp.state === "starting") return "dbxStarting";
  if (dbxMcp.state === "missing" || errorCode === "dbx_mcp_missing") return "dbxMissing";
  if (errorCode === "connection_denied") return "dbxDenied";
  if (dbxMcp.state === "error") return "dbxError";
  return null;
}

export function ObservatoryWorkspaceView({
  api,
  start,
  host,
  params,
}: ObservatoryWorkspaceViewProps): ReactElement {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>(() => (isTab(params?.tab) ? params.tab : "overview"));
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Notifications deep-link to the alerts tab while the view may already be open.
  useEffect(() => {
    if (isTab(params?.tab)) setTab(params.tab);
  }, [params?.tab]);

  const reportError = useCallback(
    (messageKey: string, error: unknown) => {
      host.notify?.(t(messageKey), error);
    },
    [host, t],
  );

  const workbench = useObservatoryWorkbench({ api, start, onError: reportError });
  const {
    phase,
    overview,
    settings: settingsResponse,
    loadError,
    settingsError,
    actionError,
    initialLoading,
    refreshingConnections,
    connectionListState,
    connectionListError,
    samplingNow,
    savingSettings,
    retryStart,
    refreshConnections,
    sampleNow,
    updateSettings,
  } = workbench;

  const connections = overview?.connections ?? [];
  const settings = settingsOf(settingsResponse);
  const selected = pickSelected(connections, selectedId, overview, settingsResponse);
  const selectedEnabled = selected ? isEnabled(selected, settingsResponse) : false;
  const details = useConnectionDetails(api, selected, selectedEnabled);
  const now = overview?.generatedAt ?? Date.now();
  const firingCount = overview?.alerts.filter((alert) => alert.state === "firing").length ?? 0;
  const hasEnabledSupported = connections.some(
    (connection) => connection.supported && isEnabled(connection, settingsResponse),
  );
  const dbxBlocked = overview ? dbxProblemOf(overview) !== null : false;
  const canSample = phase === "ready" && hasEnabledSupported && !dbxBlocked;

  const toggleConnection = (id: string, enabled: boolean): void => {
    void updateSettings({ connections: { [id]: { enabled } } });
  };
  const setConnectionEnvironment = (id: string, environment: "development" | "production"): void => {
    void updateSettings({ connections: { [id]: { environment } } });
  };

  // Push navigation and actions into Vetta's own page header.
  useEffect(() => {
    host.setHeader({
      hideTitle: true,
      left: (
        <div className="no-drag">
          {phase === "ready" ? (
            <SegmentedControl<Tab>
              items={TABS.map((key) => ({
                key,
                label: t(`tabs.${key}`),
                count: key === "alerts" ? firingCount : undefined,
              }))}
              value={tab}
              onChange={setTab}
            />
          ) : (
            <span className="text-[13px] font-medium text-foreground">{t("view.label")}</span>
          )}
        </div>
      ),
      right: (
        <div className="no-drag flex items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("header.refreshConnections")}
            title={t("header.refreshConnectionsHint")}
            disabled={phase !== "ready" || refreshingConnections}
            onClick={() => void refreshConnections()}
          >
            <span
              aria-hidden="true"
              className={`icon-[solar--refresh-linear] size-4 ${
                refreshingConnections ? "animate-spin" : ""
              }`}
            />
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={samplingNow || !canSample}
            onClick={() => void sampleNow()}
          >
            <span aria-hidden="true" className="icon-[solar--play-linear] size-3.5" />
            {samplingNow ? t("header.sampling") : t("header.sampleNow")}
          </Button>
        </div>
      ),
    });
  });

  useEffect(() => () => host.setHeader(null), [host]);

  const errorBanner = actionError ?? (overview && loadError ? loadError : null);

  const renderMain = (): ReactElement => {
    if (phase === "starting" || (initialLoading && !overview && !loadError)) {
      return <ServiceStatePanel kind="starting" />;
    }
    if (phase === "startFailed") {
      return <ServiceStatePanel kind="startFailed" onRetry={retryStart} />;
    }
    if (!overview) {
      return (
        <ServiceStatePanel
          kind="loadFailed"
          detail={loadError ? failureText(loadError.code, t) : undefined}
          onRetry={() => void workbench.refreshOverview()}
        />
      );
    }

    if (tab === "settings") {
      return (
        <SettingsTab
          settings={settingsResponse}
          error={settingsError && tab === "settings" ? settingsError : null}
          saving={savingSettings}
          onUpdate={(update) => updateSettings(update)}
        />
      );
    }

    const dbxProblem = dbxProblemOf(overview);
    if (dbxProblem) {
      return (
        <ServiceStatePanel
          kind={dbxProblem}
          busy={refreshingConnections}
          onRefreshConnections={() => void refreshConnections()}
          onOpenSettings={() => setTab("settings")}
        />
      );
    }

    if (connections.length === 0) {
      if (connectionListState === "failed") {
        return (
          <ServiceStatePanel
            kind="connectionsFailed"
            detail={connectionListError ? failureText(connectionListError.code, t) : undefined}
            busy={refreshingConnections}
            onRefreshConnections={() => void refreshConnections()}
          />
        );
      }
      // Only a finished read may claim DBX has no connections; before and during the read the
      // page says it is still reading. dbx-mcp starts on the first call, so this can take a moment.
      if (connectionListState === "done") {
        return (
          <ServiceStatePanel
            kind="noConnections"
            busy={refreshingConnections}
            onRefreshConnections={() => void refreshConnections()}
          />
        );
      }
      return <ServiceStatePanel kind="readingConnections" />;
    }

    if (tab === "alerts") {
      return <AlertsTab alerts={overview.alerts} connections={connections} />;
    }

    if (!selected) {
      return <ConnectionStatePanel kind="off" connection={connections[0]} samplingNow={samplingNow} now={now} nextRoundAt={overview.sampling.nextRoundAt} onSampleNow={() => void sampleNow()} onEnable={() => toggleConnection(connections[0].id, true)} onRefreshConnections={() => void refreshConnections()} />;
    }

    const noSupportedEnabled = !connections.some(
      (connection) => connection.supported && isEnabled(connection, settingsResponse),
    );

    if (!selected.supported) {
      return (
        <ConnectionStatePanel
          kind="unsupported"
          connection={selected}
          samplingNow={samplingNow}
          now={now}
          nextRoundAt={overview.sampling.nextRoundAt}
          onSampleNow={() => void sampleNow()}
          onEnable={() => undefined}
          onRefreshConnections={() => void refreshConnections()}
        />
      );
    }

    if (!selectedEnabled) {
      if (tab === "overview" && noSupportedEnabled) {
        return <ServiceStatePanel kind="allDisabled" />;
      }
      return (
        <ConnectionStatePanel
          kind="off"
          connection={selected}
          samplingNow={samplingNow}
          now={now}
          nextRoundAt={overview.sampling.nextRoundAt}
          onSampleNow={() => void sampleNow()}
          onEnable={() => toggleConnection(selected.id, true)}
          onRefreshConnections={() => void refreshConnections()}
        />
      );
    }

    if (selected.status === "error") {
      return (
        <ConnectionStatePanel
          kind={selected.lastError?.code === "connection_denied" ? "denied" : "failed"}
          connection={selected}
          samplingNow={samplingNow}
          now={now}
          nextRoundAt={overview.sampling.nextRoundAt}
          onSampleNow={() => void sampleNow()}
          onEnable={() => toggleConnection(selected.id, true)}
          onRefreshConnections={() => void refreshConnections()}
        />
      );
    }

    const sample = overview.latestSamples[selected.id] ?? null;
    if (!sample) {
      return (
        <ConnectionStatePanel
          kind="firstSample"
          connection={selected}
          samplingNow={samplingNow}
          now={now}
          nextRoundAt={overview.sampling.nextRoundAt}
          onSampleNow={() => void sampleNow()}
          onEnable={() => toggleConnection(selected.id, true)}
          onRefreshConnections={() => void refreshConnections()}
        />
      );
    }

    if (tab === "details") {
      return <DetailsTab overview={overview} connection={selected} details={details} />;
    }

    return (
      <OverviewTab
        api={api}
        overview={overview}
        connection={selected}
        settings={settings}
        details={details}
        now={now}
        onOpenDetails={() => setTab("details")}
      />
    );
  };

  const showRail = phase === "ready" && overview !== null && overview.connections.length > 0 && tab !== "settings";

  return (
    <div className="h-full min-h-0 overflow-y-auto bg-background text-foreground">
      <div className="mx-auto w-full max-w-6xl px-4 py-5 sm:px-6 sm:py-6 lg:px-8">
        {errorBanner ? (
          <p
            role="alert"
            className="mb-4 rounded-xl bg-destructive/10 px-3.5 py-2.5 text-[12px] leading-relaxed text-destructive"
          >
            {failureText(errorBanner.code, t)}
          </p>
        ) : null}
        {showRail ? (
          <div className="grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)] xl:grid-cols-[300px_minmax(0,1fr)]">
            <div className="min-w-0 lg:sticky lg:top-0 lg:self-start">
              <ConnectionRail
                connections={connections}
                settings={settings}
                selectedId={selected?.id ?? null}
                alerts={overview?.alerts ?? []}
                saving={savingSettings}
                onSelect={setSelectedId}
                onToggle={toggleConnection}
                onEnvironment={setConnectionEnvironment}
              />
            </div>
            <main className="min-w-0">{renderMain()}</main>
          </div>
        ) : (
          <main className="min-w-0">{renderMain()}</main>
        )}
      </div>
    </div>
  );
}

