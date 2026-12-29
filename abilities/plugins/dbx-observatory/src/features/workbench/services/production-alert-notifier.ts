import type { PluginTranslate, PluginUiApi } from "@vetta-org/plugin-sdk";
import type {
  AlertEntry,
  AlertSeverity,
  OverviewResponse,
} from "../../../../service/src/contract";
import type { ObservatoryApi } from "../../../domain/observatory-client";
import { connectionTypeLabel } from "../../../shared/formatters/connection-format";
import { alertCopy } from "../../../shared/i18n/alert-copy";

export const PRODUCTION_ALERT_POLL_INTERVAL_MS = 60_000;

const SEVERITY_RANK: Record<AlertSeverity, number> = {
  info: 0,
  warning: 1,
  critical: 2,
};

interface KnownAlert {
  severity: AlertSeverity;
  triggeredAt: number;
}

export interface ProductionAlertNotifierOptions {
  api: ObservatoryApi;
  notify: PluginUiApi["notify"];
  t: PluginTranslate;
  /** Current host locale; used for number/time formatting in the notification text. */
  getLocale: () => string;
  viewId: string;
  intervalMs?: number;
}

/**
 * Watches local overview results while the plugin is active. The first successful read is a
 * baseline so alerts that fired before activation are never backfilled. Later reads notify once
 * per new firing alert (or when its severity increases), only for production connections.
 */
export class ProductionAlertNotifier {
  private readonly api: ObservatoryApi;
  private readonly notify: PluginUiApi["notify"];
  private readonly t: PluginTranslate;
  private readonly getLocale: () => string;
  private readonly viewId: string;
  private readonly intervalMs: number;
  private timer: ReturnType<typeof setInterval> | undefined;
  private disposed = false;
  private polling = false;
  private baselineDone = false;
  private known = new Map<string, KnownAlert>();

  constructor(options: ProductionAlertNotifierOptions) {
    this.api = options.api;
    this.notify = options.notify;
    this.t = options.t;
    this.getLocale = options.getLocale;
    this.viewId = options.viewId;
    this.intervalMs = options.intervalMs ?? PRODUCTION_ALERT_POLL_INTERVAL_MS;
  }

  start(): void {
    if (this.disposed || this.timer !== undefined) return;
    void this.pollNow();
    this.timer = setInterval(() => {
      void this.pollNow();
    }, this.intervalMs);
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer !== undefined) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  /** Public for tests and for a future "check now" action; normal operation uses start(). */
  async pollNow(): Promise<void> {
    if (this.disposed || this.polling) return;
    this.polling = true;
    try {
      await this.runPoll();
    } finally {
      this.polling = false;
    }
  }

  private async runPoll(): Promise<void> {
    let overview: OverviewResponse;
    try {
      overview = await this.api.overview();
    } catch {
      // The page shows service failures; a background poll must not produce noise.
      return;
    }
    if (this.disposed) return;

    const firing = overview.alerts.filter((alert) => alert.state === "firing");
    if (!this.baselineDone) {
      this.baselineDone = true;
      this.remember(firing);
      return;
    }

    const nextKnown = new Map<string, KnownAlert>();
    const candidates: AlertEntry[] = [];
    for (const alert of firing) {
      const previous = this.known.get(alert.id);
      if (!previous || previous.triggeredAt !== alert.triggeredAt) {
        candidates.push(alert);
        nextKnown.set(alert.id, { severity: alert.severity, triggeredAt: alert.triggeredAt });
        continue;
      }
      if (SEVERITY_RANK[alert.severity] > SEVERITY_RANK[previous.severity]) {
        candidates.push(alert);
      }
      nextKnown.set(alert.id, {
        severity:
          SEVERITY_RANK[alert.severity] >= SEVERITY_RANK[previous.severity]
            ? alert.severity
            : previous.severity,
        triggeredAt: alert.triggeredAt,
      });
    }
    this.known = nextKnown;

    const productionAlerts = candidates.filter((alert) => {
      const connection = overview.connections.find((candidate) => candidate.id === alert.connectionId);
      return connection?.environment === "production";
    });
    if (productionAlerts.length === 0) return;

    const lines = productionAlerts.map((alert) => {
      const connection = overview.connections.find((candidate) => candidate.id === alert.connectionId);
      const copy = alertCopy(alert, this.t, this.getLocale());
      return this.t("notify.alertLine", {
        name: connection?.name ?? "—",
        type: connection ? connectionTypeLabel(connection) : "—",
        summary: this.t("notify.summary", { title: copy.title, detail: copy.detail }),
      });
    });
    try {
      this.notify({
        title: this.t("notify.title", { count: productionAlerts.length }),
        message: lines.join("\n"),
        variant: "warning",
        system: true,
        openView: { viewId: this.viewId, params: { tab: "alerts" } },
      });
    } catch {
      // Notification failures must not stop future polls.
    }
  }

  private remember(alerts: readonly AlertEntry[]): void {
    this.known = new Map(
      alerts.map((alert) => [alert.id, { severity: alert.severity, triggeredAt: alert.triggeredAt }]),
    );
  }
}
