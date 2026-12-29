import { definePlugin, type PluginWorkspaceViewProps } from "@vetta-org/plugin-sdk";
import { createElement } from "react";
import "./style.css";
import { WORKSPACE_VIEW_ID } from "./constants";
import { ObservatoryServiceClient } from "./domain/observatory-client";
import { ObservatoryWorkspaceView } from "./features/workbench/components/observatory-workspace-view";
import { ProductionAlertNotifier } from "./features/workbench/services/production-alert-notifier";
import type { ObservatoryHost } from "./features/workbench/services/observatory-host";
import { registerObservatoryTools } from "./tools/register-tools";

export default definePlugin({
  activate(ctx) {
    const client = new ObservatoryServiceClient(ctx.services, import.meta.url);
    const host: ObservatoryHost = {
      setHeader: (header) => ctx.ui.setWorkspaceViewHeader(WORKSPACE_VIEW_ID, header),
      notify: (message, error) => ctx.ui.notify({ message, error }),
    };
    // Stable across view renders: the view re-runs its start effect when this changes.
    const start = (): Promise<void> => client.ensureStarted().then(() => undefined);

    const alertNotifier = new ProductionAlertNotifier({
      api: client,
      notify: (options) => ctx.ui.notify(options),
      t: (key, params) => ctx.i18n.t(key, params),
      getLocale: () => ctx.i18n.locale,
      viewId: WORKSPACE_VIEW_ID,
    });

    // Always start the reminder poller, even when the first service start fails: the service
    // client keeps restarting in the background, and the notifier quietly skips polls while
    // the service cannot be reached. Starting it only after a successful start() would leave
    // reminders dead for the rest of the session if that first attempt failed.
    alertNotifier.start();
    void client.start().catch((error: unknown) => {
      ctx.ui.notify({ message: ctx.i18n.t("service.startFailed"), error });
    });

    const view = ctx.ui.registerWorkspaceView({
      id: WORKSPACE_VIEW_ID,
      label: "%view.label%",
      description: "%view.description%",
      icon: "icon-[solar--database-linear]",
      component: (props: PluginWorkspaceViewProps) =>
        createElement(ObservatoryWorkspaceView, {
          ...props,
          api: client,
          start,
          host,
        }),
    });

    const tools = registerObservatoryTools(ctx, client);

    return () => {
      tools.dispose();
      view.dispose();
      alertNotifier.dispose();
      client.dispose();
    };
  },
});
