import { definePlugin, type PluginCardProps, type PluginWorkspaceViewProps } from "@vetta-org/plugin-sdk";
import { createElement } from "react";
import { DRAFT_CARD_TYPE, WORKSPACE_VIEW_ID } from "./constants";
import { MailCenter } from "./domain/mail-center";
import { DraftCard } from "./features/drafts/components/draft-card";
import { MailWorkspaceView } from "./features/workspace/components/mail-workspace-view";
import { registerMailTools } from "./tools/register-tools";
import "./style.css";

export default definePlugin({
  activate(ctx) {
    const center = new MailCenter(ctx, import.meta.url);
    ctx.ui.registerWorkspaceView({
      id: WORKSPACE_VIEW_ID,
      label: "%view.label%",
      description: "%view.description%",
      icon: "icon-[solar--letter-linear]",
      component: (props: PluginWorkspaceViewProps) => createElement(MailWorkspaceView, { ...props, center })
    });
    ctx.ui.registerCardRenderer({ type: DRAFT_CARD_TYPE, title: "%card.draft%", component: (props: PluginCardProps) => createElement(DraftCard, { ...props, center }) });
    const tools = registerMailTools(ctx, center);
    void center.start().catch((error: unknown) => center.reportError("service.startFailed", error));
    return () => {
      for (const tool of tools) tool.dispose();
      center.dispose();
    };
  }
});
