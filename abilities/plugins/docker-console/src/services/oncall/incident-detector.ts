import type { Incident, IncidentKind } from "../../domain/incident-types";
import type { ContainerSummary, DockerEvent, StatsSample } from "../../domain/docker-types";
import type { OperationRecord } from "../../domain/operation-gate";
import { redactText } from "../../domain/redaction";

/** Three unexpected exits inside this window are a crash loop. */
export const CRASH_WINDOW_MS = 5 * 60_000;
export const CRASH_THRESHOLD = 3;
/** A restart-count increase and a die event this close together describe the same crash. */
export const CRASH_MATCH_WINDOW_MS = 2 * 60_000;
/** Several consecutive samples above this share of the limit are memory pressure. */
export const MEMORY_PRESSURE_RATIO = 0.9;
export const MEMORY_PRESSURE_SAMPLES = 3;
export const MEMORY_CLEAR_RATIO = 0.85;
/** Running this long without another restart closes crash-loop and unexpected-exit. */
export const STABLE_RUNNING_MS = 3 * 60_000;
/** A kill or stop event makes the following exit count as requested. */
export const REQUEST_GRACE_MS = 15_000;
/** A container stopped longer ago than this before startup is not news. */
export const RECENT_EXIT_MS = 10 * 60_000;
export const MAX_INCIDENTS = 100;

export interface DetectionResult {
  /** Incidents opened for the first time. Repeats of an open incident are not listed. */
  opened: Incident[];
  /** The stored incident list changed and should be saved. */
  changed: boolean;
}

export interface DetectorSnapshot {
  status: "loading" | "ready" | "unavailable";
  containers: readonly ContainerSummary[];
  stats: ReadonlyMap<string, readonly StatsSample[]>;
}

export interface DetectorContext {
  containers: readonly ContainerSummary[];
  operations: readonly OperationRecord[];
}

interface ContainerIdentity {
  id: string;
  name: string;
  composeProject: string | null;
  composeService: string | null;
}

interface RaiseOptions {
  kind: IncidentKind;
  container: ContainerIdentity;
  at: number;
  evidence: Partial<Incident["evidence"]>;
  /** Bump occurrences when an open incident of the same kind already exists. */
  occurrence: boolean;
  /** How many occurrences this event represents. */
  increment?: number;
  /** Use this count when the incident is opened for the first time. */
  initialOccurrences?: number;
  /** Resolve open incidents of this kind for the same container (crash-loop absorbs unexpected-exit). */
  absorb?: IncidentKind;
}

interface PendingCrashes {
  count: number;
  at: number;
}

const EXIT_IGNORED_ON_STARTUP = new Set([0, 130, 137, 143]);

const parseTime = (value: string | null): number | null => {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};

function lastHealthOutput(container: ContainerSummary | null): string | null {
  if (!container) return null;
  const entry = container.healthLog.at(-1);
  if (!entry?.output) return null;
  return redactText(entry.output.trim()).slice(0, 600);
}

export function evidenceFor(container: ContainerSummary | null, patch: Partial<Incident["evidence"]> = {}): Incident["evidence"] {
  return {
    exitCode: container?.exitCode ?? null,
    restartCount: container?.restartCount ?? 0,
    memoryBytes: null,
    memoryLimitBytes: container?.memoryLimitBytes ? container.memoryLimitBytes : null,
    healthOutput: lastHealthOutput(container),
    logTail: [],
    ...patch
  };
}

/** Did an approved gate operation ask this container to stop, kill or restart around `at`? */
function requestedByOperation(operations: readonly OperationRecord[], identity: ContainerIdentity, at: number): boolean {
  for (const record of operations) {
    if (record.approvedBy === null) continue;
    if (record.status !== "running" && record.status !== "succeeded" && record.status !== "failed") continue;
    if (record.requestedAt - 2_000 > at) continue;
    if (record.finishedAt !== null ? at > record.finishedAt + 5_000 : at > record.requestedAt + 60_000) continue;
    const action = record.action;
    if (record.kind === "remove-container" || (record.kind === "container" && action !== null && ["stop", "kill", "restart"].includes(action))) {
      if (record.target === identity.name || identity.id.startsWith(record.target)) return true;
      continue;
    }
    if (record.kind === "compose" && action !== null && ["stop", "restart", "down"].includes(action) && identity.composeProject) {
      const targets = record.target.split(", ").map((item) => item.trim()).filter(Boolean);
      if (targets.includes(identity.composeProject)) return true;
      if (identity.composeService && targets.includes(`${identity.composeProject}/${identity.composeService}`)) return true;
    }
  }
  return false;
}

/**
 * Pure detection logic: give it events and snapshots with an explicit clock, and it keeps the
 * incident list. It never touches the deck, timers or storage, so tests can drive it directly.
 */
export class IncidentDetector {
  private incidents: Incident[];
  private readonly requestedUntil = new Map<string, number>();
  /** Counted crash timestamps inside the crash window. */
  private readonly crashes = new Map<string, number[]>();
  /** Restart-count increases counted from snapshots whose die event has not arrived yet. */
  private readonly pendingRestartCrashes = new Map<string, PendingCrashes>();
  /** Die events counted already whose restart-count increase has not been seen yet. */
  private readonly pendingEventCrashes = new Map<string, PendingCrashes>();
  private readonly restarts = new Map<string, number>();
  private readonly memoryStreak = new Map<string, number>();
  private readonly stableSince = new Map<string, number>();
  private readonly lastSampleAt = new Map<string, number>();
  private readonly lastOomAt = new Map<string, number>();
  /** Container and kind the user dismissed; stays quiet until the problem is observed recovered. */
  private readonly suppressed = new Set<string>();

  constructor(incidents: readonly Incident[] = []) {
    this.incidents = [...incidents];
    for (const incident of incidents) {
      if (incident.status === "dismissed") this.suppressed.add(this.suppressionKey(incident.containerId, incident.kind));
    }
  }

  private suppressionKey(containerId: string, kind: IncidentKind): string {
    return `${containerId}:${kind}`;
  }

  private release(containerId: string, kind: IncidentKind): void {
    this.suppressed.delete(this.suppressionKey(containerId, kind));
  }

  private addPending(map: Map<string, PendingCrashes>, containerId: string, count: number, at: number): void {
    if (count <= 0) return;
    const existing = map.get(containerId);
    if (existing && Math.abs(at - existing.at) <= CRASH_MATCH_WINDOW_MS) {
      map.set(containerId, { count: existing.count + count, at: Math.max(existing.at, at) });
      return;
    }
    map.set(containerId, { count, at });
  }

  /**
   * `later` matches a restart increase seen after the event; a stale count from an earlier crash
   * must not swallow a new event.
   */
  private consumePending(map: Map<string, PendingCrashes>, containerId: string, at: number, limit: number, side: "earlier" | "later"): number {
    const existing = map.get(containerId);
    if (!existing) return 0;
    const distance = side === "later" ? existing.at - at : at - existing.at;
    if (distance < -1_000 || distance > CRASH_MATCH_WINDOW_MS) {
      map.delete(containerId);
      return 0;
    }
    const used = Math.min(existing.count, limit);
    if (existing.count - used <= 0) map.delete(containerId);
    else map.set(containerId, { ...existing, count: existing.count - used });
    return used;
  }

  private crashTimes(containerId: string, at: number): number[] {
    const recent = (this.crashes.get(containerId) ?? []).filter((time) => at - time <= CRASH_WINDOW_MS);
    if (recent.length) this.crashes.set(containerId, recent);
    else this.crashes.delete(containerId);
    return recent;
  }

  private addCrashes(containerId: string, at: number, count: number): number {
    if (count <= 0) return this.crashTimes(containerId, at).length;
    const recent = [...this.crashTimes(containerId, at), ...Array.from({ length: count }, () => at)];
    this.crashes.set(containerId, recent);
    return recent.length;
  }

  private clearCrashHistory(containerId: string): void {
    this.crashes.delete(containerId);
    this.pendingRestartCrashes.delete(containerId);
    this.pendingEventCrashes.delete(containerId);
    this.lastOomAt.delete(containerId);
  }

  /**
   * Count crashes reported by the restart counter. Increments already seen as die events are
   * matched first, so one crash never counts twice.
   */
  private recordRestartIncrease(containerId: string, delta: number, at: number): number {
    let remaining = delta;
    const matched = this.consumePending(this.pendingEventCrashes, containerId, at, remaining, "earlier");
    remaining -= matched;
    if (remaining > 0) {
      this.addCrashes(containerId, at, remaining);
      this.addPending(this.pendingRestartCrashes, containerId, remaining, at);
    }
    return remaining;
  }

  /** Count a die event unless a restart-count increase already counted the same crash. */
  private recordEventCrash(containerId: string, at: number): { counted: boolean; total: number } {
    if (this.consumePending(this.pendingRestartCrashes, containerId, at, 1, "later") > 0) {
      return { counted: false, total: this.crashTimes(containerId, at).length };
    }
    const total = this.addCrashes(containerId, at, 1);
    this.addPending(this.pendingEventCrashes, containerId, 1, at);
    return { counted: true, total };
  }

  /** Mark an incident dismissed and stay quiet until the problem recovers. */
  dismiss(incidentId: string, at: number): boolean {
    const incident = this.incidents.find((candidate) => candidate.id === incidentId && candidate.status === "open");
    if (!incident) return false;
    this.replace({ ...incident, status: "dismissed", closedAt: at });
    this.suppressed.add(this.suppressionKey(incident.containerId, incident.kind));
    return true;
  }

  /** Close every open incident, e.g. when on-call is switched off. */
  closeAll(at: number): boolean {
    let changed = false;
    this.incidents = this.incidents.map((incident) => {
      if (incident.status !== "open") return incident;
      changed = true;
      return { ...incident, status: "resolved" as const, closedAt: at };
    });
    return changed;
  }

  /** Forget everything observed so far; persisted incidents stay as history. */
  resetRuntime(): void {
    this.requestedUntil.clear();
    this.crashes.clear();
    this.pendingRestartCrashes.clear();
    this.pendingEventCrashes.clear();
    this.restarts.clear();
    this.memoryStreak.clear();
    this.stableSince.clear();
    this.lastSampleAt.clear();
    this.lastOomAt.clear();
  }

  list(): readonly Incident[] {
    return this.incidents;
  }

  replace(incident: Incident): void {
    this.incidents = this.incidents.map((current) => (current.id === incident.id ? incident : current));
  }

  private closeFor(containerId: string, at: number, status: "resolved" | "dismissed"): boolean {
    let changed = false;
    this.incidents = this.incidents.map((incident) => {
      if (incident.status !== "open" || incident.containerId !== containerId) return incident;
      changed = true;
      return { ...incident, status, closedAt: at };
    });
    return changed;
  }

  private resolve(containerId: string, kind: IncidentKind, at: number): boolean {
    let changed = false;
    this.incidents = this.incidents.map((incident) => {
      if (incident.status !== "open" || incident.containerId !== containerId || incident.kind !== kind) return incident;
      changed = true;
      return { ...incident, status: "resolved" as const, closedAt: at };
    });
    return changed;
  }

  private openFor(containerId: string, kind: IncidentKind): Incident | undefined {
    return this.incidents.find((incident) => incident.status === "open" && incident.containerId === containerId && incident.kind === kind);
  }

  private raise(options: RaiseOptions): { incident: Incident | null; opened: boolean; changed: boolean } {
    const { kind, container, at, occurrence, absorb } = options;
    let changed = false;
    // Folding an earlier unexpected exit into a crash loop keeps its crash count.
    const absorbed = absorb
      ? this.incidents.find((incident) => incident.status === "open" && incident.containerId === container.id && incident.kind === absorb)
      : undefined;
    if (absorbed && kind === "out-of-memory" && at - absorbed.openedAt <= 5_000 && absorbed.diagnosis === null) {
      // The same OOM kill produced a short-lived unexpected-exit; keep only one incident.
      this.incidents = this.incidents.filter((incident) => incident.id !== absorbed.id);
      changed = true;
    } else if (absorb) {
      changed = this.resolve(container.id, absorb, at) || changed;
    }
    const open = this.openFor(container.id, kind);
    if (open) {
      if (!occurrence) return { incident: open, opened: false, changed };
      const updated: Incident = {
        ...open,
        lastSeenAt: Math.max(open.lastSeenAt, at),
        occurrences: open.occurrences + (options.increment ?? 1),
        evidence: { ...open.evidence, ...options.evidence }
      };
      this.replace(updated);
      return { incident: updated, opened: false, changed: true };
    }
    if (this.suppressed.has(this.suppressionKey(container.id, kind))) {
      const dismissed = this.incidents.find((incident) => incident.containerId === container.id && incident.kind === kind && incident.status === "dismissed");
      return { incident: dismissed ?? null, opened: false, changed };
    }
    const incident: Incident = {
      id: crypto.randomUUID(),
      kind,
      containerId: container.id,
      containerName: container.name,
      composeProject: container.composeProject,
      openedAt: at,
      lastSeenAt: at,
      occurrences: options.initialOccurrences ?? (kind === "crash-loop" && absorbed ? absorbed.occurrences + 1 : 1),
      status: "open",
      closedAt: null,
      evidence: evidenceFor(null, options.evidence),
      diagnosis: null
    };
    this.incidents = [incident, ...this.incidents].sort((left, right) => right.openedAt - left.openedAt);
    this.trim();
    return { incident, opened: true, changed: true };
  }

  private trim(): void {
    if (this.incidents.length <= MAX_INCIDENTS) return;
    const open = this.incidents.filter((incident) => incident.status === "open");
    const closed = this.incidents.filter((incident) => incident.status !== "open");
    this.incidents = [...open, ...closed].slice(0, MAX_INCIDENTS).sort((left, right) => right.openedAt - left.openedAt);
  }

  private identityOf(event: DockerEvent, containers: readonly ContainerSummary[]): { container: ContainerSummary | null; identity: ContainerIdentity } {
    const container = containers.find((item) => item.id === event.actorId) ?? containers.find((item) => item.name === event.name) ?? null;
    return {
      container,
      identity: {
        id: container?.id ?? event.actorId,
        name: container?.name ?? event.name,
        composeProject: container?.compose?.project ?? null,
        composeService: container?.compose?.service ?? null
      }
    };
  }

  private isRequested(identity: ContainerIdentity, operations: readonly OperationRecord[], at: number): boolean {
    return (this.requestedUntil.get(identity.id) ?? 0) >= at || requestedByOperation(operations, identity, at);
  }

  private dismissIgnored(ignored: readonly string[], now: number): boolean {
    let changed = false;
    this.incidents = this.incidents.map((incident) => {
      if (incident.status !== "open" || !ignored.includes(incident.containerName)) return incident;
      changed = true;
      return { ...incident, status: "dismissed" as const, closedAt: now };
    });
    return changed;
  }

  /** Feed fresh Docker events (oldest first). */
  observeEvents(events: readonly DockerEvent[], context: DetectorContext, now: number, ignored: readonly string[]): DetectionResult {
    let changed = false;
    const opened: Incident[] = [];
    const record = (result: { incident: Incident | null; opened: boolean; changed: boolean }): void => {
      changed = changed || result.changed;
      if (result.opened && result.incident) opened.push(result.incident);
    };
    const resolve = (containerId: string, kind: IncidentKind, at: number): void => {
      changed = this.resolve(containerId, kind, at) || changed;
    };
    const sorted = [...events].sort((left, right) => left.at - right.at);
    for (const event of sorted) {
      const { container, identity } = this.identityOf(event, context.containers);
      if (ignored.includes(identity.name)) continue;
      switch (event.action) {
        case "kill":
        case "stop": {
          this.requestedUntil.set(identity.id, event.at + REQUEST_GRACE_MS);
          break;
        }
        case "die": {
          if (this.isRequested(identity, context.operations, event.at)) break;
          const exitCode = event.exitCode ?? container?.exitCode ?? 0;
          if (exitCode === 0) break;
          this.stableSince.delete(identity.id);
          const oomAt = this.lastOomAt.get(identity.id) ?? 0;
          if (oomAt > 0 && Math.abs(event.at - oomAt) <= 5_000) break;
          const crash = this.recordEventCrash(identity.id, event.at);
          const evidence = evidenceFor(container, { exitCode });
          if (crash.total >= CRASH_THRESHOLD || this.openFor(identity.id, "crash-loop")) {
            record(this.raise({
              kind: "crash-loop", container: identity, at: event.at, evidence,
              occurrence: crash.counted, increment: 1, initialOccurrences: crash.total, absorb: "unexpected-exit"
            }));
          } else {
            record(this.raise({ kind: "unexpected-exit", container: identity, at: event.at, evidence, occurrence: true }));
          }
          break;
        }
        case "oom": {
          this.lastOomAt.set(identity.id, event.at);
          record(this.raise({ kind: "out-of-memory", container: identity, at: event.at, evidence: evidenceFor(container), occurrence: true, absorb: "unexpected-exit" }));
          break;
        }
        case "health_status": {
          if (event.detail === "unhealthy") {
            record(this.raise({ kind: "unhealthy", container: identity, at: event.at, evidence: evidenceFor(container), occurrence: true }));
          } else if (event.detail === "healthy") {
            this.release(identity.id, "unhealthy");
            resolve(identity.id, "unhealthy", event.at);
          }
          break;
        }
        case "start":
        case "restart":
        case "unpause": {
          this.release(identity.id, "out-of-memory");
          this.release(identity.id, "unexpected-exit");
          if (!this.stableSince.has(identity.id)) this.stableSince.set(identity.id, event.at);
          break;
        }
        case "destroy":
        case "remove": {
          changed = this.closeFor(identity.id, event.at, "resolved") || changed;
          this.requestedUntil.delete(identity.id);
          this.restarts.delete(identity.id);
          this.memoryStreak.delete(identity.id);
          this.stableSince.delete(identity.id);
          this.lastSampleAt.delete(identity.id);
          this.clearCrashHistory(identity.id);
          for (const kind of ["crash-loop", "unexpected-exit", "out-of-memory", "unhealthy", "memory-pressure"] as const) this.release(identity.id, kind);
          break;
        }
        default:
          break;
      }
    }
    if (ignored.length) changed = this.dismissIgnored(ignored, now) || changed;
    return { opened, changed };
  }

  /** Feed the current container list and usage history. */
  observeSnapshot(snapshot: DetectorSnapshot, context: DetectorContext, now: number, ignored: readonly string[]): DetectionResult {
    let changed = false;
    const opened: Incident[] = [];
    if (snapshot.status !== "ready") return { opened, changed };
    const record = (result: { incident: Incident | null; opened: boolean; changed: boolean }): void => {
      changed = changed || result.changed;
      if (result.opened && result.incident) opened.push(result.incident);
    };
    const resolve = (containerId: string, kind: IncidentKind): void => {
      changed = this.resolve(containerId, kind, now) || changed;
    };
    const known = new Set<string>();
    for (const container of snapshot.containers) {
      known.add(container.id);
      if (ignored.includes(container.name)) continue;
      const identity: ContainerIdentity = {
        id: container.id,
        name: container.name,
        composeProject: container.compose?.project ?? null,
        composeService: container.compose?.service ?? null
      };
      const requested = this.isRequested(identity, context.operations, now);
      const previousRestarts = this.restarts.get(container.id);
      const first = previousRestarts === undefined;
      const restartIncreased = previousRestarts !== undefined && container.restartCount > previousRestarts;
      this.restarts.set(container.id, container.restartCount);
      const openCrash = this.openFor(container.id, "crash-loop");

      if (container.health === "unhealthy" && (container.state === "running" || container.state === "restarting")) {
        record(this.raise({ kind: "unhealthy", container: identity, at: now, evidence: evidenceFor(container), occurrence: false }));
      } else if (container.health !== "unhealthy") {
        this.release(container.id, "unhealthy");
        resolve(container.id, "unhealthy");
      }

      if (restartIncreased) {
        this.stableSince.delete(container.id);
        const newCrashes = requested ? 0 : this.recordRestartIncrease(container.id, container.restartCount - (previousRestarts ?? 0), now);
        const crashCount = this.crashTimes(container.id, now).length;
        if (openCrash) {
          if (newCrashes > 0) {
            record(this.raise({
              kind: "crash-loop", container: identity, at: now, evidence: evidenceFor(container, { exitCode: container.exitCode }),
              occurrence: true, increment: newCrashes
            }));
          }
        } else if (crashCount >= CRASH_THRESHOLD) {
          record(this.raise({
            kind: "crash-loop", container: identity, at: now, evidence: evidenceFor(container, { exitCode: container.exitCode }),
            occurrence: false, initialOccurrences: crashCount, absorb: "unexpected-exit"
          }));
        }
      }

      if (first && (container.state === "exited" || container.state === "dead") && this.recentlyFinished(container, now) && !requested) {
        if (container.oomKilled) {
          record(this.raise({ kind: "out-of-memory", container: identity, at: now, evidence: evidenceFor(container), occurrence: false, absorb: "unexpected-exit" }));
        } else if (container.restartCount >= CRASH_THRESHOLD) {
          record(this.raise({
            kind: "crash-loop", container: identity, at: now, evidence: evidenceFor(container, { exitCode: container.exitCode }),
            occurrence: false, initialOccurrences: container.restartCount, absorb: "unexpected-exit"
          }));
        } else if (container.exitCode !== 0 && !EXIT_IGNORED_ON_STARTUP.has(container.exitCode)) {
          record(this.raise({ kind: "unexpected-exit", container: identity, at: now, evidence: evidenceFor(container, { exitCode: container.exitCode }), occurrence: false }));
        }
      } else if (first && container.state === "restarting" && container.restartCount >= CRASH_THRESHOLD && !requested) {
        record(this.raise({
          kind: "crash-loop", container: identity, at: now, evidence: evidenceFor(container, { exitCode: container.exitCode }),
          occurrence: false, initialOccurrences: container.restartCount, absorb: "unexpected-exit"
        }));
      } else if (first && container.state === "running" && container.restartCount >= CRASH_THRESHOLD && this.recentlyStarted(container, now) && !requested) {
        // A container that restarted several times and only just came back may still be looping.
        record(this.raise({
          kind: "crash-loop", container: identity, at: now, evidence: evidenceFor(container, { exitCode: container.exitCode }),
          occurrence: false, initialOccurrences: container.restartCount, absorb: "unexpected-exit"
        }));
      }

      if (container.state === "running") {
        this.release(container.id, "out-of-memory");
        this.release(container.id, "unexpected-exit");
        if (!this.stableSince.has(container.id)) this.stableSince.set(container.id, now);
        const stableSince = this.stableSince.get(container.id)!;
        if (now - stableSince >= STABLE_RUNNING_MS) {
          this.release(container.id, "crash-loop");
          if (this.resolve(container.id, "unexpected-exit", now)) changed = true;
          if (this.resolve(container.id, "crash-loop", now)) changed = true;
          this.clearCrashHistory(container.id);
        }
      } else if (container.state !== "restarting") {
        this.stableSince.delete(container.id);
      }

      this.observeMemory(container, snapshot.stats.get(container.id) ?? [], now, identity, record, resolve);
    }

    // Containers that are gone take their open incidents with them.
    const missing = new Set<string>();
    for (const incident of this.incidents) {
      if (incident.status === "open" && !known.has(incident.containerId)) missing.add(incident.containerId);
    }
    for (const containerId of missing) {
      changed = this.closeFor(containerId, now, "resolved") || changed;
      this.requestedUntil.delete(containerId);
      this.restarts.delete(containerId);
      this.memoryStreak.delete(containerId);
      this.stableSince.delete(containerId);
      this.lastSampleAt.delete(containerId);
      this.clearCrashHistory(containerId);
      for (const kind of ["crash-loop", "unexpected-exit", "out-of-memory", "unhealthy", "memory-pressure"] as const) this.release(containerId, kind);
    }
    if (ignored.length) changed = this.dismissIgnored(ignored, now) || changed;
    return { opened, changed };
  }

  /** Close open incidents for containers the user no longer wants watched. */
  ignore(ignored: readonly string[], now: number): DetectionResult {
    return { opened: [], changed: ignored.length ? this.dismissIgnored(ignored, now) : false };
  }

  private recentlyFinished(container: ContainerSummary, now: number): boolean {
    const finished = parseTime(container.finishedAt);
    return finished !== null && now - finished <= RECENT_EXIT_MS;
  }

  private recentlyStarted(container: ContainerSummary, now: number): boolean {
    const started = parseTime(container.startedAt);
    return started !== null && now - started <= RECENT_EXIT_MS;
  }

  private observeMemory(
    container: ContainerSummary,
    samples: readonly StatsSample[],
    now: number,
    identity: ContainerIdentity,
    record: (result: { incident: Incident | null; opened: boolean; changed: boolean }) => void,
    resolve: (containerId: string, kind: IncidentKind) => void
  ): void {
    const lastProcessed = this.lastSampleAt.get(container.id) ?? 0;
    const fresh = samples.filter((sample) => sample.at > lastProcessed);
    if (container.state !== "running") {
      this.memoryStreak.delete(container.id);
      this.release(container.id, "memory-pressure");
      resolve(container.id, "memory-pressure");
      if (fresh.length) this.lastSampleAt.set(container.id, fresh.at(-1)!.at);
      return;
    }
    for (const sample of fresh) {
      const limit = sample.memoryLimitBytes > 0 ? sample.memoryLimitBytes : container.memoryLimitBytes;
      if (limit <= 0) {
        this.memoryStreak.set(container.id, 0);
        this.release(container.id, "memory-pressure");
        resolve(container.id, "memory-pressure");
        continue;
      }
      const ratio = sample.memoryBytes / limit;
      if (ratio >= MEMORY_PRESSURE_RATIO) {
        const streak = (this.memoryStreak.get(container.id) ?? 0) + 1;
        this.memoryStreak.set(container.id, streak);
        if (streak >= MEMORY_PRESSURE_SAMPLES) {
          record(this.raise({
            kind: "memory-pressure", container: identity, at: now,
            evidence: evidenceFor(container, { memoryBytes: sample.memoryBytes, memoryLimitBytes: limit }), occurrence: false
          }));
        }
      } else if (ratio < MEMORY_CLEAR_RATIO) {
        this.memoryStreak.set(container.id, 0);
        this.release(container.id, "memory-pressure");
        resolve(container.id, "memory-pressure");
      }
    }
    if (fresh.length) this.lastSampleAt.set(container.id, fresh.at(-1)!.at);
    if (container.memoryLimitBytes <= 0 && !fresh.some((sample) => sample.memoryLimitBytes > 0)) {
      this.release(container.id, "memory-pressure");
      resolve(container.id, "memory-pressure");
    }
  }
}
