import type {
  PluginContext,
  PluginScheduleHandle,
  PluginScheduleProgress,
  PluginScheduleRunContext,
} from "@vetta-org/plugin-sdk";
import type { ObservatoryStore } from "../domain/observatory-store";
import type { ObservatoryAlert, SiteProfile } from "../domain/observatory-types";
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

export interface ObservatorySchedules {
  audit?: PluginScheduleHandle;
  refresh?: PluginScheduleHandle;
  runAuditNow(): Promise<boolean>;
  runRefreshNow(): Promise<boolean>;
  dispose(): void;
}

/**
 * Register the two background tasks on the host clock (`ctx.schedule.register`):
 * a 6-hourly deterministic audit and a 12-hourly platform data refresh.
 * Tasks only run while Vetta is running; missed runs catch up once.
 */
export function registerObservatorySchedules(
  ctx: PluginContext,
  store: ObservatoryStore,
  options: { workbenchViewId: string },
): ObservatorySchedules {
  const handles: PluginScheduleHandle[] = [];
  const { workbenchViewId } = options;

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

  const registerSweep = (
    id: "observatory-audit" | "observatory-refresh",
    labelKey: string,
    every: { hours: number },
    run: (sweepOptions: SweepOptions) => Promise<SweepSummary>,
  ): PluginScheduleHandle | undefined => {
    if (!ctx.permissions.has("schedule.register") || typeof ctx.schedule?.register !== "function") return undefined;
    try {
      const handle = ctx.schedule.register({
        id,
        label: `%${labelKey}%`,
        every,
        catchUp: "once",
        retry: { attempts: 1, delayMs: 60_000 },
        timeoutMs: 20 * 60_000,
        run: async (context: PluginScheduleRunContext) => {
          const update = handleManualProgress(context.reason);
          const summary = await run({
            signal: context.signal,
            reason: context.reason,
            reportProgress: (progress) => {
              context.reportProgress(progress);
              update?.(progress);
            },
          });
          update?.({ fraction: 1 }, true, summary.errors.length > 0 && summary.sitesProcessed === 0 ? "error" : "success");
          if (summary.newAlertNotices.length > 0) {
            notifySweepAlerts(ctx, summary.newAlertNotices, workbenchViewId, {
              system: context.reason === "schedule",
            });
          }
          if (summary.sitesProcessed === 0 && summary.errors.length > 0) {
            throw new Error(summary.errors.map((e) => e.message).join("; "));
          }
        },
      });
      handles.push(handle);
      return handle;
    } catch {
      return undefined;
    }
  };

  const audit = registerSweep("observatory-audit", "schedule.auditLabel", { hours: 6 }, (sweepOptions) =>
    runAuditSweep(ctx, store, sweepOptions),
  );
  const refresh = registerSweep("observatory-refresh", "schedule.refreshLabel", { hours: 12 }, (sweepOptions) =>
    runRefreshSweep(ctx, store, sweepOptions),
  );

  return {
    audit,
    refresh,
    async runAuditNow() {
      if (audit) return audit.runNow();
      const summary = await runAuditSweep(ctx, store, { reason: "manual" });
      if (summary.newAlertNotices.length > 0) {
        notifySweepAlerts(ctx, summary.newAlertNotices, workbenchViewId, { system: false });
      }
      return true;
    },
    async runRefreshNow() {
      if (refresh) return refresh.runNow();
      const summary = await runRefreshSweep(ctx, store, { reason: "manual" });
      if (summary.newAlertNotices.length > 0) {
        notifySweepAlerts(ctx, summary.newAlertNotices, workbenchViewId, { system: false });
      }
      return true;
    },
    dispose() {
      for (const handle of handles) {
        handle.dispose();
      }
      handles.length = 0;
    },
  } satisfies ObservatorySchedules;
}

export function disposeSchedules(schedules: ObservatorySchedules | null): void {
  schedules?.dispose();
}
