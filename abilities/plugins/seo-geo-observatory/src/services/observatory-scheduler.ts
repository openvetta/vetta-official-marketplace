import type {
  Disposable,
  PluginContext,
  PluginScheduleHandle,
  PluginScheduleProgress,
  PluginScheduleRunContext,
  PluginScheduleStatus,
} from "@vetta-org/plugin-sdk";
import type { ObservatoryStore } from "../domain/observatory-store";
import type { ObservatoryAlert, SiteProfile } from "../domain/observatory-types";
import {
  resolveScheduleSetting,
  SCHEDULE_TASK_KEYS,
  toScheduleTrigger,
  type ScheduleTaskKey,
} from "../domain/schedule-settings";
import { refreshSiteObservatory } from "./observatory-orchestrator";
import { runLiveSiteAudit } from "./safe-http-client";

export type ObservatorySweepTab = "audit" | "crawlerRadar" | "overview";

export interface SweepAlertNotice {
  site: SiteProfile;
  alerts: ObservatoryAlert[];
  tab: ObservatorySweepTab;
}

export interface SweepSummary {
  sitesProcessed: number;
  newAlertNotices: SweepAlertNotice[];
  errors: Array<{ siteId: string; message: string }>;
}

interface SweepOptions {
  signal?: AbortSignal;
  reportProgress?: (progress: PluginScheduleProgress) => void;
  reason?: "schedule" | "manual";
}

function alertIdsOf(store: ObservatoryStore, siteId: string): Set<string> {
  const alerts = store.getState().snapshots[siteId]?.alerts ?? [];
  return new Set(alerts.map((a) => a.id));
}

function collectNewAlerts(store: ObservatoryStore, siteId: string, before: Set<string>): ObservatoryAlert[] {
  const alerts = store.getState().snapshots[siteId]?.alerts ?? [];
  return alerts.filter((a) => !before.has(a.id));
}

/** Re-run the zero-config live audit for every tracked site and report newly appearing alerts. */
export async function runAuditSweep(
  ctx: PluginContext,
  store: ObservatoryStore,
  options: SweepOptions = {},
): Promise<SweepSummary> {
  await store.ensureLoaded();
  const sites = [...store.getState().sites];
  const summary: SweepSummary = { sitesProcessed: 0, newAlertNotices: [], errors: [] };

  for (let i = 0; i < sites.length; i += 1) {
    if (options.signal?.aborted) break;
    const site = sites[i];
    options.reportProgress?.({
      fraction: i / Math.max(1, sites.length),
      message: `${site.domain} (${i + 1}/${sites.length})`,
    });
    const before = alertIdsOf(store, site.id);
    try {
      const run = await runLiveSiteAudit(ctx, site.id, site.primaryUrl);
      await store.recordAuditRun(run);
      summary.sitesProcessed += 1;
      const newAlerts = collectNewAlerts(store, site.id, before);
      if (newAlerts.length > 0) {
        summary.newAlertNotices.push({ site, alerts: newAlerts, tab: "audit" });
      }
    } catch (error) {
      summary.errors.push({ siteId: site.id, message: error instanceof Error ? error.message : String(error) });
    }
  }

  options.reportProgress?.({ fraction: 1 });
  return summary;
}

/** Refresh every connected platform slice (GSC / Bing / Baidu / Cloudflare / PSI) for all sites. */
export async function runRefreshSweep(
  ctx: PluginContext,
  store: ObservatoryStore,
  options: SweepOptions = {},
): Promise<SweepSummary> {
  await store.ensureLoaded();
  const sites = [...store.getState().sites];
  const summary: SweepSummary = { sitesProcessed: 0, newAlertNotices: [], errors: [] };

  for (let i = 0; i < sites.length; i += 1) {
    if (options.signal?.aborted) break;
    const site = sites[i];
    options.reportProgress?.({
      fraction: i / Math.max(1, sites.length),
      message: `${site.domain} (${i + 1}/${sites.length})`,
    });
    const before = alertIdsOf(store, site.id);
    try {
      await refreshSiteObservatory(ctx, store, site);
      summary.sitesProcessed += 1;
      const newAlerts = collectNewAlerts(store, site.id, before);
      if (newAlerts.length > 0) {
        const cloudflareOnly = newAlerts.every(
          (a) => a.kind === "ai-crawler-spike" || a.kind === "4xx-5xx-spike",
        );
        summary.newAlertNotices.push({ site, alerts: newAlerts, tab: cloudflareOnly ? "crawlerRadar" : "overview" });
      }
    } catch (error) {
      summary.errors.push({ siteId: site.id, message: error instanceof Error ? error.message : String(error) });
    }
  }

  options.reportProgress?.({ fraction: 1 });
  return summary;
}

function notifySweepAlerts(
  ctx: PluginContext,
  notices: SweepAlertNotice[],
  workbenchViewId: string,
  options: { system: boolean },
): void {
  for (const notice of notices.slice(0, 3)) {
    const top = notice.alerts[0];
    const count = notice.alerts.length;
    const message =
      count > 1
        ? `${notice.site.domain}: ${top.title} (+${count - 1})`
        : `${notice.site.domain}: ${top.title}`;
    try {
      ctx.ui.notify({
        message,
        variant: top.severity === "critical" ? "error" : "warning",
        system: options.system && ctx.permissions.has("notifications.system"),
        openView: {
          viewId: workbenchViewId,
          params: { site: notice.site.id, tab: notice.tab },
        },
      });
    } catch {
      // Older hosts ignore unknown notify fields; never let notification failures break a sweep.
    }
  }
}

export type ScheduleStatuses = Partial<Record<ScheduleTaskKey, PluginScheduleStatus>>;

export interface ObservatorySchedules {
  /** False when the host has no scheduler or the permission is missing. */
  readonly available: boolean;
  /** Same reference until a status changes. */
  getStatuses(): ScheduleStatuses;
  subscribe(listener: () => void): () => void;
  runNow(key: ScheduleTaskKey): Promise<boolean>;
  dispose(): void;
}

const TASKS: Record<ScheduleTaskKey, { id: string; labelKey: string; sweep: typeof runAuditSweep }> = {
  audit: { id: "observatory-audit", labelKey: "schedule.auditLabel", sweep: runAuditSweep },
  refresh: { id: "observatory-refresh", labelKey: "schedule.refreshLabel", sweep: runRefreshSweep },
};

/**
 * Register the two background tasks on the host clock (`ctx.schedule.register`) and keep their timing
 * in step with the user's settings in the store, including changes made in another window.
 * Tasks only run while Vetta is running; missed runs catch up once.
 */
export function registerObservatorySchedules(
  ctx: PluginContext,
  store: ObservatoryStore,
  options: { workbenchViewId: string },
): ObservatorySchedules {
  const { workbenchViewId } = options;
  const registered = new Map<ScheduleTaskKey, { handle: PluginScheduleHandle; statusListener: Disposable }>();
  const appliedTriggers = new Map<ScheduleTaskKey, string>();
  const listeners = new Set<() => void>();
  let statuses: ScheduleStatuses = {};

  const setStatus = (key: ScheduleTaskKey, status: PluginScheduleStatus) => {
    statuses = { ...statuses, [key]: status };
    for (const listener of listeners) listener();
  };

  const handleManualProgress = (reason: "schedule" | "manual") => {
    if (reason !== "manual") return null;
    const notification = ctx.ui.notify({ message: ctx.i18n.t("schedule.running"), durationMs: 0 });
    if (!notification || typeof notification.update !== "function") return null;
    return (progress: PluginScheduleProgress, done = false, variant: "success" | "error" = "success") => {
      if (done) {
        notification.update({ message: ctx.i18n.t("schedule.done"), variant, durationMs: 4000 });
        return;
      }
      const pct = progress.fraction !== undefined ? ` ${Math.round(progress.fraction * 100)}%` : "";
      notification.update({
        message: `${ctx.i18n.t("schedule.running")}${pct}${progress.message ? ` · ${progress.message}` : ""}`,
      });
    };
  };

  const runTask = async (key: ScheduleTaskKey, context: PluginScheduleRunContext): Promise<void> => {
    const update = handleManualProgress(context.reason);
    const summary = await TASKS[key].sweep(ctx, store, {
      signal: context.signal,
      reason: context.reason,
      reportProgress: (progress) => {
        context.reportProgress(progress);
        update?.(progress);
      },
    });
    update?.({ fraction: 1 }, true, summary.errors.length > 0 && summary.sitesProcessed === 0 ? "error" : "success");
    if (summary.newAlertNotices.length > 0) {
      notifySweepAlerts(ctx, summary.newAlertNotices, workbenchViewId, { system: context.reason === "schedule" });
    }
    if (summary.sitesProcessed === 0 && summary.errors.length > 0) {
      throw new Error(summary.errors.map((e) => e.message).join("; "));
    }
  };

  const release = (key: ScheduleTaskKey) => {
    const entry = registered.get(key);
    registered.delete(key);
    entry?.statusListener.dispose();
    entry?.handle.dispose();
  };

  /**
   * Re-registering the same id in the same tick replaces the timing only: the host keeps the run
   * history, the user's switch and a run that is already in progress.
   */
  const applySettings = () => {
    if (!ctx.permissions.has("schedule.register") || typeof ctx.schedule?.register !== "function") return;
    for (const key of SCHEDULE_TASK_KEYS) {
      const trigger = toScheduleTrigger(resolveScheduleSetting(store.getState().scheduleSettings, key));
      const signature = JSON.stringify(trigger);
      if (appliedTriggers.get(key) === signature) continue;
      appliedTriggers.set(key, signature);
      release(key);
      try {
        const handle = ctx.schedule.register({
          id: TASKS[key].id,
          label: `%${TASKS[key].labelKey}%`,
          ...trigger,
          catchUp: "once",
          retry: { attempts: 1, delayMs: 60_000 },
          timeoutMs: 20 * 60_000,
          run: (context) => runTask(key, context),
        });
        registered.set(key, { handle, statusListener: handle.onDidChange((status) => setStatus(key, status)) });
        void handle.getStatus().then(
          (status) => {
            if (registered.get(key)?.handle === handle) setStatus(key, status);
          },
          () => undefined,
        );
      } catch {
        // The host rejected the task; manual sweeps still work without it.
      }
    }
  };

  // Saved settings load asynchronously. The host waits 15s before the first automatic run,
  // so registering with the defaults first does not start a task the user turned off.
  applySettings();
  const unsubscribeStore = store.subscribe(applySettings);

  return {
    get available() {
      return registered.size > 0;
    },
    getStatuses: () => statuses,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async runNow(key) {
      const entry = registered.get(key);
      if (entry) return entry.handle.runNow();
      const summary = await TASKS[key].sweep(ctx, store, { reason: "manual" });
      if (summary.newAlertNotices.length > 0) {
        notifySweepAlerts(ctx, summary.newAlertNotices, workbenchViewId, { system: false });
      }
      return true;
    },
    dispose() {
      unsubscribeStore();
      for (const key of SCHEDULE_TASK_KEYS) release(key);
      listeners.clear();
    },
  };
}
