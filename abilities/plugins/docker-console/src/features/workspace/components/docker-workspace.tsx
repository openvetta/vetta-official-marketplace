import { useTranslation, type PluginWorkspaceViewProps } from "@vetta-org/plugin-sdk";
import { SegmentedControl } from "@vetta-org/theme-ui/plugin-ui";
import { useEffect, type ReactElement } from "react";
import type { ConsoleDeck, WorkspaceParams } from "../../../console-deck";
import { WORKSPACE_TABS, type WorkspaceTab } from "../../../constants";
import { EngineNotice } from "../../../shared/components/engine-notice";
import { useObservable } from "../../../shared/state/observable";
import { AgentCenterPage } from "../../agent-center/components/agent-center-page";
import { ContainersPage } from "../../containers/components/containers-page";
import { OverviewPage } from "../../overview/components/overview-page";
import { ResourcesPage } from "../../resources/components/resources-page";
import { TopologyPage } from "../../topology/components/topology-page";
import { EngineMenu } from "./engine-menu";

const TAB_ICONS: Record<WorkspaceTab, string> = {
  overview: "icon-[solar--pulse-2-linear]",
  containers: "icon-[solar--box-linear]",
  topology: "icon-[solar--share-circle-linear]",
  resources: "icon-[solar--database-linear]",
  agent: "icon-[solar--shield-user-linear]"
};
const PAGES = { overview: OverviewPage, containers: ContainersPage, topology: TopologyPage, resources: ResourcesPage, agent: AgentCenterPage } as const;

/** The plugin's one page. Its tabs sit in Vetta's title bar, so there is no second bar below it. */
export function DockerWorkspace({ deck, params = {} }: Partial<PluginWorkspaceViewProps> & { deck: ConsoleDeck }): ReactElement {
  const { t } = useTranslation();
  const { status, failure } = useObservable(deck.store.state);
  const incidents = useObservable(deck.incidents.incidents);
  const operations = useObservable(deck.gate.records);
  const tab = WORKSPACE_TABS.find((candidate) => candidate === params.tab) ?? "overview";
  const attention = incidents.filter((incident) => incident.status === "open").length + operations.filter((operation) => operation.status === "waiting").length;
  const Page = PAGES[tab];

  useEffect(() => deck.store.watch(), [deck]);
  useEffect(() => {
    deck.setHeader({
      hideTitle: true,
      left: (
        <div className="no-drag">
          <SegmentedControl<WorkspaceTab>
            items={WORKSPACE_TABS.map((key) => ({ key, label: t(`tab.${key}`), icon: TAB_ICONS[key], ...(key === "agent" ? { badge: attention } : {}) }))}
            value={tab}
            onChange={(next) => deck.open({ tab: next })}
          />
        </div>
      ),
      right: <div className="no-drag"><EngineMenu deck={deck} /></div>
    });
  }, [deck, tab, attention, t]);
  useEffect(() => () => deck.setHeader(null), [deck]);

  // The agent page is settings and history; it stays useful while Docker is down.
  return (
    <div className="h-full min-h-0 text-foreground">
      {status === "unavailable" && tab !== "agent" ? <EngineNotice deck={deck} failure={failure} /> : <Page deck={deck} params={params as WorkspaceParams} />}
    </div>
  );
}
