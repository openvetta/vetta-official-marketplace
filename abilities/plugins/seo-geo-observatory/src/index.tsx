import { useEffect } from "react";
import { definePlugin, type Disposable, type PluginAbilityDetailSlotProps, type PluginWorkspaceViewProps } from "@vetta-org/plugin-sdk";
import "./style.css";
import { ObservatoryStore, STATE_FILE } from "./domain/observatory-store";
import { SiteActivityTab } from "./features/activity-panel/components/site-activity-tab";
import { AbilitySetupSlot } from "./features/workbench/components/ability-setup-slot";
import { ObservatoryWorkbench } from "./features/workbench/components/observatory-workbench";
import { useObservatoryStore } from "./features/workbench/hooks/use-observatory-store";
import { registerObservatorySchedules } from "./services/observatory-scheduler";
import { registerObservatoryTools } from "./tools/register-tools";

const WORKBENCH_VIEW_ID = "observatory";
// Omitting `icon` makes the host fall back to the marketplace PNG from plugin.json.
const NAV_ICON_CLASS = "icon-[solar--radar-2-linear]";

export default definePlugin({
  activate(ctx) {
    const store = new ObservatoryStore(ctx);
    void store.ensureLoaded();
    void store.refreshHostProjects();
    void store.refreshGrants();

    const disposables: Disposable[] = [];

    // Live Vetta sidebar projects & spaces (`ctx.projects` / `ctx.spaces`, Plugin API 2.23+)
    if (ctx.permissions.has("projects.read")) {
      if (typeof ctx.projects?.onDidChange === "function") {
        disposables.push(ctx.projects.onDidChange(() => void store.refreshHostProjects()));
      }
      if (typeof ctx.spaces?.onDidChange === "function") {
        disposables.push(ctx.spaces.onDidChange(() => void store.refreshHostProjects()));
      }
    }

    // Directory grants the user hands to this plugin through `ctx.fs.pickDirectory`
    if (typeof ctx.fs?.onDidChangeGrants === "function") {
      disposables.push(ctx.fs.onDidChangeGrants(() => void store.refreshGrants()));
    }

    // Cross-window state sync through committed storage revisions
    if (typeof ctx.storage?.onDidChange === "function") {
      disposables.push(
        ctx.storage.onDidChange((event) => {
          if (event.changedPaths.includes(STATE_FILE)) {
            void store.syncFromStorage();
          }
        }),
      );
    }

    // Automatically learn Vetta sidebar projects from active conversations
    if (ctx.permissions.has("agent.session.read")) {
      disposables.push(
        ctx.conversation.on((event) => {
          if (event.type === "conversation-changed" && event.conversation.cwd) {
            void store.recordKnownProject(event.conversation.cwd);
          }
        }),
      );
    }

    // Right-click any folder in Vetta File Explorer to bind it to the active site
    if (ctx.permissions.has("ui.file-explorer.context-menu")) {
      disposables.push(
        ctx.fileExplorer.registerContextMenuAction({
          id: "bind-folder-to-site",
          label: "%nav.contextMenuBind%",
          icon: <span className={`${NAV_ICON_CLASS} size-4`} aria-hidden />,
          when: { resourceType: "directory" },
          run: async ({ entry, workspaceRoot }) => {
            await store.ensureLoaded();
            const targetPath = entry.isDirectory ? entry.path : workspaceRoot?.path;
            if (!targetPath) return;
            await store.recordKnownProject(targetPath, entry.name);
            const active = store.getActiveSite();
            if (active) {
              await store.bindRepoPath(active.id, targetPath);
              ctx.ui.notify({
                message: `${active.domain} -> ${targetPath}`,
                variant: "success",
                openView: { viewId: WORKBENCH_VIEW_ID, params: { site: active.id, tab: "connections" } },
              });
            } else {
              ctx.ui.openWorkspaceView(WORKBENCH_VIEW_ID, { params: { tab: "connections" } });
            }
          },
        }),
      );
    }

    // Background tasks registered on the host clock (audit every 6h, platform refresh every 12h unless the user changed it)
    const schedules = registerObservatorySchedules(ctx, store, { workbenchViewId: WORKBENCH_VIEW_ID });
    disposables.push({ dispose: () => schedules.dispose() });

    if (ctx.permissions.has("ui.slot.workspace-view")) {
      const WorkbenchView = (props: PluginWorkspaceViewProps) => (
        <ObservatoryWorkbench {...props} ctx={ctx} store={store} schedules={schedules} />
      );
      disposables.push(
        ctx.ui.registerWorkspaceView({
          id: WORKBENCH_VIEW_ID,
          label: "%nav.label%",
          description: "%nav.description%",
          icon: NAV_ICON_CLASS,
          component: WorkbenchView,
          sidebar: true,
        }),
      );
    }

    if (ctx.permissions.has("ui.slot.activity-tab")) {
      const ActivityComponent = () => (
        <SiteActivityTab ctx={ctx} store={store} workbenchViewId={WORKBENCH_VIEW_ID} />
      );
      disposables.push(
        ctx.ui.registerActivityTab({
          id: "site-seo-geo",
          label: "%nav.activityTab%",
          icon: <span className={`${NAV_ICON_CLASS} size-4`} aria-hidden />,
          scope_use: ["project", "conversation"],
          initiallyVisible: false,
          component: ActivityComponent,
          useMeta: ({ cwd }) => {
            const { state } = useObservatoryStore(store);
            useEffect(() => {
              if (cwd) {
                void store.recordKnownProject(cwd);
              }
            }, [cwd]);
            const matched = store.findSiteForCwd(cwd);
            if (!matched) return null;
            const alertCount = state.snapshots[matched.id]?.alerts.length ?? 0;
            return {
              label: matched.domain,
              badge: alertCount > 0 ? alertCount : undefined,
            };
          },
        }),
      );
    }

    if (ctx.permissions.has("ui.slot.ability-detail")) {
      const SetupSlotComponent = (props: PluginAbilityDetailSlotProps) => (
        <AbilitySetupSlot {...props} ctx={ctx} store={store} viewId={WORKBENCH_VIEW_ID} />
      );
      disposables.push(
        ctx.ui.registerAbilityDetailSlot({
          id: "setup-summary",
          abilityId: "seo-geo-observatory",
          component: SetupSlotComponent,
        }),
      );
    }

    // All Agent tools use Vetta's native minimal tool-call rendering
    disposables.push(registerObservatoryTools(ctx, store));

    return () => {
      for (const d of disposables) {
        d.dispose();
      }
    };
  },
});
