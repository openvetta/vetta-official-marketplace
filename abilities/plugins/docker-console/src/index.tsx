import { definePlugin, type PluginCardProps, type PluginWorkspaceViewProps } from "@vetta-org/plugin-sdk";
import { APPROVAL_CARD_TYPE, PROJECT_TAB_ID, WORKSPACE_VIEW_ID } from "./constants";
import { ConsoleDeck } from "./console-deck";
import { ApprovalCard } from "./features/approvals/components/approval-card";
import { pendingApprovalCard } from "./features/approvals/pending-approval-card";
import { ProjectPanel } from "./features/project-panel/components/project-panel";
import { useProjectTab } from "./features/project-panel/hooks/use-project-tab";
import { DockerWorkspace } from "./features/workspace/components/docker-workspace";
import { registerAgentAccess } from "./tools/register-tools";
import "./style.css";

export default definePlugin({
  activate(ctx) {
    const deck = new ConsoleDeck(ctx);
    ctx.ui.registerWorkspaceView({
      id: WORKSPACE_VIEW_ID,
      label: "%view.label%",
      description: "%view.description%",
      icon: "icon-[solar--box-minimalistic-linear]",
      component: (props: PluginWorkspaceViewProps) => <DockerWorkspace {...props} deck={deck} />
    });
    ctx.ui.registerActivityTab({
      id: PROJECT_TAB_ID,
      label: "%tab.project%",
      scope_use: ["project", "conversation"],
      component: () => <ProjectPanel deck={deck} />,
      useMeta: ({ cwd }) => useProjectTab(deck, cwd)
    });
    ctx.ui.registerCardRenderer({
      type: APPROVAL_CARD_TYPE,
      title: "%card.approval%",
      component: (props: PluginCardProps) => <ApprovalCard {...props} deck={deck} />,
      pendingFor: pendingApprovalCard
    });
    // Tools are registered before anything is read; each tool waits for `deck.ready` itself.
    const access = registerAgentAccess(deck);
    const conversation = ctx.conversation.on((event) => {
      if (event.type === "conversation-changed") deck.conversationCwd.set(event.conversation.cwd);
    });
    const updateBadge = (): void => {
      const count = deck.incidents.incidents.get().filter((incident) => incident.status === "open").length + deck.gate.records.get().filter((record) => record.status === "waiting").length;
      ctx.ui.setWorkspaceViewBadge(WORKSPACE_VIEW_ID, count > 0 ? { kind: "count", count, tone: "warning" } : null);
    };
    const badges = [deck.incidents.incidents.subscribe(updateBadge), deck.gate.records.subscribe(updateBadge)];
    void deck.start().catch((error: unknown) => deck.reportError("error.start", error));
    return () => {
      // Stop the page side first, then the tools, and only then the deck: disposing the gate turns
      // every waiting request into an answer, so no agent call is left hanging.
      conversation.dispose();
      for (const stop of badges) stop();
      for (const registration of access) registration.dispose();
      deck.dispose();
    };
  }
});
