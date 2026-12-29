import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import { type ReactElement, useEffect } from "react";
import type { ConsoleDeck, WorkspaceParams } from "../../../console-deck";
import { SectionHeading } from "../../../shared/components/section-heading";
import { useObservable } from "../../../shared/state/observable";
import { AgentSettingsPanel } from "./agent-settings-panel";
import { IncidentDetail } from "./incident-detail";
import { IncidentList } from "./incident-list";
import { OperationHistory } from "./operation-history";
import { PendingApprovalsSection } from "./pending-approvals-section";
import { PermissionLevelPanel } from "./permission-level-panel";

export function AgentCenterPage({ deck, params }: { deck: ConsoleDeck; params: WorkspaceParams }): ReactElement {
  const { t } = useTranslation();
  const settings = useObservable(deck.settings.state);
  const incidents = useObservable(deck.incidents.incidents);
  const operations = useObservable(deck.gate.records);
  const snapshot = useObservable(deck.store.state);

  useEffect(() => {
    const target = params.section ?? (params.incident ? "incidents" : params.operation ? "pending" : undefined);
    if (!target) return;
    document.getElementById(`agent-section-${target}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [params.section, params.incident, params.operation]);

  const selectedIncident = params.incident ? incidents.find((incident) => incident.id === params.incident) : undefined;
  const openCount = incidents.filter((incident) => incident.status === "open").length;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-7 px-6 py-5 lg:flex-row lg:gap-10">
        <div className="flex min-w-0 flex-1 flex-col gap-7">
          {snapshot.status === "unavailable" ? (
            <div className="flex items-center gap-2 rounded-lg bg-foreground/[0.04] px-3 py-2 text-[12px] text-muted-foreground">
              <span aria-hidden="true" className="icon-[solar--plug-circle-linear] size-4 shrink-0" />
              <span className="min-w-0 flex-1">{t("agent.offline")}</span>
              <Button variant="ghost" size="xs" onClick={() => deck.store.reset()}>{t("common.retry")}</Button>
            </div>
          ) : null}

          <div id="agent-section-access">
            <PermissionLevelPanel deck={deck} autonomy={settings.autonomy} />
          </div>

          <div id="agent-section-pending">
            <PendingApprovalsSection deck={deck} operations={operations} selectedOperationId={params.operation} />
          </div>

          <div id="agent-section-incidents">
            {params.incident ? (
              <>
                <SectionHeading title={t("agent.incidents.title")} count={openCount} />
                <div className="pt-4">
                  {selectedIncident ? (
                    <IncidentDetail deck={deck} incident={selectedIncident} records={operations} containers={snapshot.containers} />
                  ) : (
                    <div className="flex flex-col items-start gap-2">
                      <p className="text-[12px] text-muted-foreground">{t("agent.incidents.missing")}</p>
                      <Button variant="secondary" size="sm" onClick={() => deck.open({ tab: "agent", section: "incidents" })}>
                        {t("agent.incidents.back")}
                      </Button>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <IncidentList deck={deck} incidents={incidents} loading={snapshot.status === "loading"} />
            )}
          </div>

          <div id="agent-section-records">
            <OperationHistory deck={deck} records={operations} />
          </div>
        </div>

        <aside id="agent-section-settings" className="w-full shrink-0 lg:w-[320px]">
          <AgentSettingsPanel deck={deck} settings={settings} containers={snapshot.containers} dockerStatus={snapshot.status} />
        </aside>
      </div>
    </div>
  );
}
