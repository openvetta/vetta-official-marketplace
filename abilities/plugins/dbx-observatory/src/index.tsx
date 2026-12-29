import { definePlugin, type PluginToolCallSlotProps } from "@vetta-org/plugin-sdk";
import { ApprovalGate } from "./domain/approval-gate";
import { DbxServiceClient } from "./domain/dbx-client";
import { ResultStore } from "./domain/result-store";
import { QueryCard } from "./features/query-result/components/query-card";
import { SchemaCard } from "./features/schema-view/components/schema-card";
import { SettingsView } from "./features/settings/components/settings-view";
import { ExecuteCard } from "./features/write-approval/components/execute-card";
import type { CardDeps } from "./shared/state/card-deps";
import { registerTools } from "./tools/register-tools";
import { TOOL_NAMES } from "./tools/tool-context";
import "./style.css";

export default definePlugin({
  activate(ctx) {
    const api = new DbxServiceClient(ctx.services, import.meta.url);
    const gate = new ApprovalGate();
    const results = new ResultStore();
    const deps: CardDeps = {
      api,
      gate,
      results,
      insertText: (text) => ctx.conversation.insertText(text),
      copy: (text) => navigator.clipboard.writeText(text),
    };
    const notify = (key: string): void => {
      ctx.ui.notify({ message: ctx.i18n.t(key), variant: key === "export.copyFailed" ? "error" : "success" });
    };

    // A failed start is retried by the client and explained by the first card or the settings page.
    void api.start().catch(() => undefined);

    const disposables = [
      // Slots come first: the host checks for them when a tool registers.
      ctx.ui.registerToolCallSlot({
        id: "query-card",
        toolName: TOOL_NAMES.query,
        component: (props: PluginToolCallSlotProps) => <QueryCard {...props} deps={deps} onNotify={notify} />,
      }),
      ctx.ui.registerToolCallSlot({
        id: "execute-card",
        toolName: TOOL_NAMES.execute,
        component: (props: PluginToolCallSlotProps) => <ExecuteCard {...props} deps={deps} onNotify={notify} />,
      }),
      ctx.ui.registerToolCallSlot({
        id: "schema-card",
        toolName: TOOL_NAMES.schema,
        component: (props: PluginToolCallSlotProps) => <SchemaCard {...props} deps={deps} />,
      }),
      ctx.ui.registerWorkspaceView({
        id: "config",
        label: "%view.label%",
        description: "%view.description%",
        icon: "icon-[solar--database-linear]",
        // Lives in Settings, not in the sidebar.
        sidebar: false,
        component: () => (
          <SettingsView api={api} onSaveFailed={(error) => ctx.ui.notify({ message: ctx.i18n.t("settings.saveFailed"), error })} />
        ),
      }),
      ...registerTools({ ctx, api, gate, results }),
    ];

    return () => {
      gate.cancelAll();
      for (const disposable of disposables) disposable.dispose();
      api.dispose();
    };
  },
});
