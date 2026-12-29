import { WORKSPACE_VIEW_ID } from "../../constants";
import type { ConsoleDeck } from "../../console-deck";
import type { ConsoleSettings } from "../../domain/console-settings";
import type { Incident, IncidentDesk, IncidentDiagnosis } from "../../domain/incident-types";
import { redactText } from "../../domain/redaction";
import { SerialFile, type TextStorage } from "../../domain/serial-file";
import { Observable } from "../../shared/state/observable";
import { IncidentDetector, type DetectionResult } from "./incident-detector";
import { localDate, parseIncidents, parseUsage, type OncallUsage } from "./incident-storage";
import { runIncidentDiagnosis } from "./oncall-diagnosis";

/** The same container and problem are diagnosed automatically at most once per this window. */
export const AUTO_COOLDOWN_MS = 30 * 60_000;
/** Stop retrying automatically after this many failures in a row. */
export const MAX_CONSECUTIVE_FAILURES = 2;

export class OncallWatch implements IncidentDesk {
  readonly incidents = new Observable<readonly Incident[]>([]);
  private readonly file: SerialFile;
  private readonly usageFile: SerialFile;
  private detector = new IncidentDetector([]);
  private usage: OncallUsage = { date: localDate(Date.now()), count: 0, consecutiveFailures: 0, cooldowns: {} };
  private readonly cooldowns = new Map<string, number>();
  private readonly unsubscribers: Array<() => void> = [];
  private readonly pendingNotify: Incident[] = [];
  private readonly queuedAuto = new Set<string>();
  private readonly activeManual = new Map<string, Promise<void>>();
  private notifyScheduled = false;
  private queue: Promise<void> = Promise.resolve();
  private started = false;
  private disposed = false;
  private lastSettings: ConsoleSettings | null = null;

  constructor(
    private readonly deck: ConsoleDeck,
    storage: TextStorage,
    private readonly onStorageError: (error: unknown) => void
  ) {
    this.file = new SerialFile(storage, "incidents.json", onStorageError);
    this.usageFile = new SerialFile(storage, "oncall-usage.json", onStorageError);
  }

  async start(): Promise<void> {
    if (this.started || this.disposed) return;
    this.started = true;
    const now = Date.now();
    const loaded = parseIncidents(await this.readFile(this.file), now);
    if (this.disposed) return;
    this.detector = new IncidentDetector(loaded.incidents);
    this.incidents.set(loaded.incidents);
    if (loaded.repaired) this.persist();
    const today = localDate(now);
    this.usage = parseUsage(await this.readFile(this.usageFile), today);
    if (this.disposed) return;
    for (const [key, until] of Object.entries(this.usage.cooldowns)) {
      if (until > now) this.cooldowns.set(key, until);
    }

    this.unsubscribers.push(
      this.deck.store.onEvents((events) => this.handleEvents(events)),
      this.deck.store.state.subscribe(() => this.handleState()),
      this.deck.settings.state.subscribe(() => this.handleSettings())
    );
    this.lastSettings = this.deck.settings.current();
    this.deck.store.setBackgroundStats(this.lastSettings.oncallMode !== "off");
    this.handleState();
    if (this.lastSettings.oncallMode === "diagnose") this.scheduleOpenWithoutDiagnosis();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const unsubscribe of this.unsubscribers.splice(0)) unsubscribe();
    this.pendingNotify.length = 0;
  }

  async diagnose(incidentId: string): Promise<void> {
    if (this.disposed) return;
    const existing = this.activeManual.get(incidentId);
    if (existing) return existing;
    const task = this.enqueue(async () => {
      if (this.disposed) return;
      const incident = this.find(incidentId);
      if (!incident) return;
      await this.runDiagnosis(incident, false);
    });
    this.activeManual.set(incidentId, task);
    void task.finally(() => {
      if (this.activeManual.get(incidentId) === task) this.activeManual.delete(incidentId);
    });
    return task;
  }

  dismiss(incidentId: string): void {
    if (this.disposed) return;
    if (!this.detector.dismiss(incidentId, Date.now())) return;
    this.incidents.set(this.detector.list());
    this.persist();
  }

  private find(incidentId: string): Incident | null {
    return this.detector.list().find((incident) => incident.id === incidentId) ?? null;
  }

  private settings(): ConsoleSettings {
    return this.deck.settings.current();
  }

  private async readFile(file: SerialFile): Promise<unknown> {
    try {
      return await file.read();
    } catch (error) {
      this.onStorageError(error);
      return null;
    }
  }

  private persist(): void {
    if (this.disposed) return;
    void this.file.write(this.detector.list());
  }

  private persistUsage(): void {
    if (this.disposed) return;
    const now = Date.now();
    for (const [key, until] of this.cooldowns) if (until <= now) this.cooldowns.delete(key);
    void this.usageFile.write({ ...this.usage, cooldowns: Object.fromEntries(this.cooldowns) });
  }

  private updateIncident(incidentId: string, change: Partial<Incident> | ((incident: Incident) => Partial<Incident>)): boolean {
    if (this.disposed) return false;
    const current = this.find(incidentId);
    if (!current) return false;
    const patch = typeof change === "function" ? change(current) : change;
    this.detector.replace({ ...current, ...patch });
    this.incidents.set(this.detector.list());
    this.persist();
    return true;
  }

  private handleEvents(events: Parameters<IncidentDetector["observeEvents"]>[0]): void {
    if (this.disposed) return;
    const settings = this.settings();
    if (settings.oncallMode === "off" || events.length === 0) return;
    const snapshot = this.deck.store.state.get();
    const result = this.detector.observeEvents(
      events,
      { containers: snapshot.containers, operations: this.deck.gate.records.get() },
      Date.now(),
      settings.oncallIgnored
    );
    this.applyResult(result);
  }

  private handleState(): void {
    if (this.disposed) return;
    const settings = this.settings();
    if (settings.oncallMode === "off") return;
    const snapshot = this.deck.store.state.get();
    const result = this.detector.observeSnapshot(
      { status: snapshot.status, containers: snapshot.containers, stats: snapshot.stats },
      { containers: snapshot.containers, operations: this.deck.gate.records.get() },
      Date.now(),
      settings.oncallIgnored
    );
    this.applyResult(result);
  }

  private handleSettings(): void {
    if (this.disposed) return;
    const settings = this.settings();
    const previous = this.lastSettings;
    this.lastSettings = settings;
    this.deck.store.setBackgroundStats(settings.oncallMode !== "off");
    if (!previous) return;
    if (previous.oncallIgnored.join("\n") !== settings.oncallIgnored.join("\n")) {
      this.applyResult(this.detector.ignore(settings.oncallIgnored, Date.now()));
    }
    if (previous.oncallMode !== settings.oncallMode || previous.oncallModel !== settings.oncallModel) {
      // The user changed how diagnoses run; let automatic ones try again.
      if (this.usage.consecutiveFailures > 0) {
        this.usage = { ...this.usage, consecutiveFailures: 0 };
        this.persistUsage();
      }
      if (previous.oncallMode !== "off" && settings.oncallMode === "off") this.stopWatching();
      if (previous.oncallMode === "off" && settings.oncallMode !== "off") this.handleState();
      if (settings.oncallMode === "diagnose") this.scheduleOpenWithoutDiagnosis();
    }
  }

  /** On-call was switched off: close open incidents and forget what was observed. */
  private stopWatching(): void {
    const now = Date.now();
    const closed = this.detector.closeAll(now);
    this.detector.resetRuntime();
    if (closed) {
      this.incidents.set(this.detector.list());
      this.persist();
    }
    this.pendingNotify.length = 0;
    this.queuedAuto.clear();
  }

  private applyResult(result: DetectionResult): void {
    if (this.disposed) return;
    if (result.changed) {
      this.incidents.set(this.detector.list());
      this.persist();
    }
    if (!result.opened.length) return;
    for (const incident of result.opened) void this.fetchLogTail(incident);
    this.scheduleNotify(result.opened);
    this.scheduleAuto(result.opened);
  }

  private async fetchLogTail(incident: Incident): Promise<void> {
    try {
      const lines = await this.deck.client.logs(incident.containerId, { tail: 20 });
      if (this.disposed) return;
      const tail = lines.slice(-20).map((line) => `${line.stream === "stderr" ? "ERR" : "OUT"} ${redactText(line.text).slice(0, 300)}`);
      this.updateIncident(incident.id, (current) => (current.evidence.logTail.length === 0 ? { evidence: { ...current.evidence, logTail: tail } } : {}));
    } catch {
      // The container may already be gone; the incident keeps an empty log tail.
    }
  }

  private scheduleNotify(incidents: readonly Incident[]): void {
    this.pendingNotify.push(...incidents);
    if (this.notifyScheduled) return;
    this.notifyScheduled = true;
    queueMicrotask(() => this.flushNotify());
  }

  private flushNotify(): void {
    this.notifyScheduled = false;
    const pending = this.pendingNotify.splice(0);
    if (this.disposed || !pending.length) return;
    const settings = this.settings();
    if (settings.oncallMode === "off") return;
    const first = pending[0]!;
    const message = pending.length === 1
      ? this.deck.t("oncall.notify.one", { name: first.containerName, problem: this.deck.t(`oncall.kind.${first.kind}`) })
      : this.deck.t("oncall.notify.many", { count: pending.length, names: [...new Set(pending.map((incident) => incident.containerName))].join(", ") });
    this.deck.ctx.ui.notify({
      message,
      variant: "warning",
      system: true,
      openView: { viewId: WORKSPACE_VIEW_ID, params: { tab: "agent", incident: first.id } }
    });
  }

  private scheduleOpenWithoutDiagnosis(): void {
    for (const incident of this.detector.list()) {
      if (incident.status === "open" && !incident.diagnosis) this.enqueueAuto(incident.id);
    }
  }

  private scheduleAuto(incidents: readonly Incident[]): void {
    if (this.settings().oncallMode !== "diagnose") return;
    for (const incident of incidents) this.enqueueAuto(incident.id);
  }

  private enqueueAuto(incidentId: string): void {
    if (this.disposed || this.queuedAuto.has(incidentId)) return;
    this.queuedAuto.add(incidentId);
    void this.enqueue(async () => {
      try {
        await this.runAuto(incidentId);
      } finally {
        this.queuedAuto.delete(incidentId);
      }
    });
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.queue.then(task).catch(() => {});
    this.queue = next;
    return next;
  }

  private async runAuto(incidentId: string): Promise<void> {
    if (this.disposed) return;
    const settings = this.settings();
    if (settings.oncallMode !== "diagnose") return;
    const incident = this.find(incidentId);
    if (!incident || incident.status !== "open") return;
    if (this.usage.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) return;
    const now = Date.now();
    // Cooldown follows the name, so a rebuilt container with a new id is still covered.
    const key = incident.containerName;
    if ((this.cooldowns.get(key) ?? 0) > now) return;
    if (incident.diagnosis && now - incident.diagnosis.startedAt < AUTO_COOLDOWN_MS) return;
    const today = localDate(now);
    if (this.usage.date !== today) this.usage = { ...this.usage, date: today, count: 0 };
    if (this.usage.count >= settings.oncallDailyLimit) return;
    this.usage = { ...this.usage, count: this.usage.count + 1 };
    this.cooldowns.set(key, now + AUTO_COOLDOWN_MS);
    this.persistUsage();
    await this.runDiagnosis(incident, true);
  }

  private async runDiagnosis(incident: Incident, auto: boolean): Promise<void> {
    if (this.disposed) return;
    const settings = this.settings();
    const initial: IncidentDiagnosis = {
      status: "running",
      startedAt: Date.now(),
      finishedAt: null,
      modelKey: settings.oncallModel,
      steps: [],
      report: "",
      rootCause: "",
      operationIds: [],
      error: null,
      tokens: 0
    };
    if (!this.updateIncident(incident.id, { diagnosis: initial })) return;
    try {
      await runIncidentDiagnosis({
        deck: this.deck,
        incident: { ...incident, diagnosis: initial },
        isDisposed: () => this.disposed,
        update: (change) => {
          if (this.disposed) return;
          this.updateIncident(incident.id, (current) => (current.diagnosis ? { diagnosis: change(current.diagnosis) } : {}));
        }
      });
      if (this.disposed) return;
      this.usage = { ...this.usage, consecutiveFailures: 0 };
      this.persistUsage();
    } catch (error) {
      if (this.disposed) return;
      const message = error instanceof Error ? error.message : String(error);
      this.updateIncident(incident.id, (current) => (current.diagnosis
        ? { diagnosis: { ...current.diagnosis, status: "failed", finishedAt: Date.now(), error: redactText(message) } }
        : {}));
      if (auto) {
        this.usage = { ...this.usage, consecutiveFailures: this.usage.consecutiveFailures + 1 };
        this.persistUsage();
        this.deck.ctx.ui.notify({
          message: this.deck.t("oncall.diagnosis.failed.auto", { name: incident.containerName }),
          error,
          variant: "warning",
          system: true,
          openView: { viewId: WORKSPACE_VIEW_ID, params: { tab: "agent", incident: incident.id } }
        });
      } else {
        this.deck.ctx.ui.notify({
          message: this.deck.t("oncall.diagnosis.failed.manual", { name: incident.containerName }),
          error,
          modelSettingsAction: () => this.deck.open({ tab: "agent", section: "settings" })
        });
      }
    }
  }
}
