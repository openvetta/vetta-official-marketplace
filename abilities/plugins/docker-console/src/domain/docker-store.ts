import { Observable } from "../shared/state/observable";
import type { DockerClient } from "./docker-client";
import { type DockerFailure, failureFromError } from "./docker-failure";
import type { ComposeProject, ContainerSummary, DiskUsage, DockerEvent, EngineInfo, NetworkSummary, StatsSample } from "./docker-types";

export const STATS_HISTORY = 180;
const EVENT_HISTORY = 400;
const EVENT_OVERLAP_MS = 2_000;
/** How far back the event feed starts, so the timeline is not empty on first open. */
const INITIAL_EVENT_WINDOW_MS = 60 * 60_000;

/** Seconds between rounds, with somebody looking (`live`) and without. */
const PACE = {
  tick: { live: 4_000, idle: 15_000 },
  containers: { live: 15_000, idle: 60_000 },
  stats: { live: 1_500, idle: 30_000 },
  unavailable: { live: 6_000, idle: 30_000 }
} as const;

export interface ResourceState {
  status: "idle" | "loading" | "ready" | "failed";
  disk: DiskUsage | null;
  networks: NetworkSummary[];
  loadedAt: number | null;
  failure: DockerFailure | null;
}

export interface DockerSnapshot {
  status: "loading" | "ready" | "unavailable";
  failure: DockerFailure | null;
  engine: EngineInfo | null;
  containers: ContainerSummary[];
  /** Oldest first, by full container id. Stopped containers keep no history. */
  stats: ReadonlyMap<string, readonly StatsSample[]>;
  /** Newest first. */
  events: readonly DockerEvent[];
  resources: ResourceState;
}

const EMPTY_RESOURCES: ResourceState = { status: "idle", disk: null, networks: [], loadedAt: null, failure: null };
const EMPTY: DockerSnapshot = { status: "loading", failure: null, engine: null, containers: [], stats: new Map(), events: [], resources: EMPTY_RESOURCES };

export function composeProjects(containers: readonly ContainerSummary[]): ComposeProject[] {
  const projects = new Map<string, ComposeProject>();
  for (const container of containers) {
    if (!container.compose) continue;
    const { project, workingDir, configFiles, environmentFiles } = container.compose;
    const known = projects.get(project);
    if (known) known.containers.push(container);
    else projects.set(project, { name: project, workingDir, configFiles, environmentFiles, containers: [container] });
  }
  return [...projects.values()].sort((left, right) => left.name.localeCompare(right.name));
}

/** Match an exact name, a full id, or an unambiguous id prefix. */
export function findContainer(containers: readonly ContainerSummary[], reference: string): ContainerSummary | null {
  const text = reference.trim().replace(/^\//u, "");
  const exact = containers.find((container) => container.name === text || container.id === text);
  if (exact || !/^[0-9a-f]{4,}$/u.test(text)) return exact ?? null;
  const matches = containers.filter((container) => container.id.startsWith(text));
  return matches.length === 1 ? matches[0]! : null;
}

/**
 * Follows one Docker engine: containers, events and usage. Polls instead of streaming, so there is
 * no long-lived process to lose, and slows down when no page is open.
 */
export class DockerStore {
  readonly state = new Observable<DockerSnapshot>(EMPTY);
  private readonly eventListeners = new Set<(events: DockerEvent[]) => void>();
  private watchers = 0;
  private backgroundStats = false;
  private disposed = false;
  private generation = 0;
  private tickTimer: ReturnType<typeof setTimeout> | undefined;
  private statsTimer: ReturnType<typeof setTimeout> | undefined;
  private ticking: Promise<void> | null = null;
  private sampling = false;
  private refreshing: Promise<void> | null = null;
  private loadingResources: Promise<void> | null = null;
  private containersAt = 0;
  private eventsUntil = 0;
  private seenEvents = new Set<string>();

  constructor(private readonly client: DockerClient) {}

  start(): void {
    void this.tick();
  }

  dispose(): void {
    this.disposed = true;
    this.generation += 1;
    clearTimeout(this.tickTimer);
    clearTimeout(this.statsTimer);
    this.eventListeners.clear();
  }

  /** Forget everything and connect again, e.g. after the Docker context changed. */
  reset(): void {
    this.generation += 1;
    this.eventsUntil = 0;
    this.seenEvents.clear();
    this.refreshing = null;
    this.loadingResources = null;
    this.containersAt = 0;
    this.ticking = null;
    this.state.set(EMPTY);
    void this.tick();
  }

  /** Keep the numbers live while a page is open. Returns the release. */
  watch(): () => void {
    this.watchers += 1;
    if (this.watchers === 1) {
      void this.tick();
      void this.sample();
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.watchers -= 1;
    };
  }

  /** Sample usage slowly even when no page is open; the watch needs it to see memory pressure. */
  setBackgroundStats(enabled: boolean): void {
    this.backgroundStats = enabled;
    if (enabled) void this.sample();
  }

  /** New events only, oldest first. History loaded at start is not replayed. */
  onEvents(listener: (events: DockerEvent[]) => void): () => void {
    this.eventListeners.add(listener);
    return () => { this.eventListeners.delete(listener); };
  }

  find(reference: string): ContainerSummary | null {
    return findContainer(this.state.get().containers, reference);
  }

  /** Read the container list now. Callers that follow a change should await this. */
  refresh(): Promise<void> {
    this.refreshing ??= this.refreshContainers().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  loadResources(): Promise<void> {
    this.loadingResources ??= this.readResources().finally(() => { this.loadingResources = null; });
    return this.loadingResources;
  }

  private pace(kind: keyof typeof PACE): number {
    return this.watchers > 0 ? PACE[kind].live : PACE[kind].idle;
  }

  private tick(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    clearTimeout(this.tickTimer);
    const generation = this.generation;
    this.ticking ??= this.round(generation).finally(() => {
      // A reset already started a newer round; do not schedule a second polling loop.
      if (generation !== this.generation) return;
      this.ticking = null;
      if (this.disposed) return;
      clearTimeout(this.tickTimer);
      this.tickTimer = setTimeout(() => void this.tick(), this.pace(this.state.get().status === "unavailable" ? "unavailable" : "tick"));
    });
    return this.ticking;
  }

  private async round(generation: number): Promise<void> {
    try {
      const initial = this.state.get();
      let engine = initial.engine;
      let engineRead = false;
      if (initial.status !== "ready") {
        engine = await this.client.engine();
        if (generation !== this.generation) return;
        engineRead = true;
        if (initial.engine && initial.engine.id !== engine.id) {
          this.reset();
          return;
        }
        this.state.update((state) => ({ ...state, engine }));
      }
      const fresh = await this.readEvents(generation);
      if (generation !== this.generation) return;
      const current = this.state.get();
      const needsRefresh = fresh.length > 0 || current.status !== "ready" || Date.now() - this.containersAt > this.pace("containers");
      if (needsRefresh) {
        if (!engineRead) {
          const latest = await this.client.engine();
          if (generation !== this.generation) return;
          if (engine && latest.id !== engine.id) {
            this.reset();
            return;
          }
          engine = latest;
          if (!this.state.get().engine) this.state.update((state) => ({ ...state, engine }));
        }
        await this.refreshContainers();
        if (generation !== this.generation) return;
      }
      if (fresh.length && generation === this.generation) for (const listener of [...this.eventListeners]) listener(fresh);
    } catch (error) {
      if (generation === this.generation) this.fail(error);
    }
  }

  private fail(error: unknown): void {
    this.eventsUntil = 0;
    this.state.update((state) => ({ ...state, status: "unavailable", failure: failureFromError(error), stats: new Map() }));
  }

  private async readEvents(generation: number): Promise<DockerEvent[]> {
    const until = Date.now();
    const first = this.eventsUntil === 0;
    const since = first ? until - INITIAL_EVENT_WINDOW_MS : this.eventsUntil - EVENT_OVERLAP_MS;
    const events = await this.client.events(since, until);
    if (generation !== this.generation) return [];
    this.eventsUntil = until;
    const fresh = events.filter((event) => !this.seenEvents.has(event.key));
    if (!fresh.length) return [];
    this.state.update((state) => ({ ...state, events: [...[...fresh].reverse(), ...state.events].slice(0, EVENT_HISTORY) }));
    this.seenEvents = new Set(this.state.get().events.map((event) => event.key));
    return first ? [] : fresh;
  }

  private async refreshContainers(): Promise<void> {
    const generation = this.generation;
    const containers = await this.client.containers();
    if (generation !== this.generation) return;
    let engine = this.state.get().engine;
    if (!engine) {
      engine = await this.client.engine();
      if (generation !== this.generation) return;
    }
    this.containersAt = Date.now();
    containers.sort((left, right) => left.name.localeCompare(right.name));
    this.state.update((state) => {
      const running = new Set(containers.filter((container) => container.state === "running" || container.state === "paused").map((container) => container.id));
      const stats = new Map([...state.stats].filter(([id]) => running.has(id)));
      return { ...state, status: "ready", failure: null, engine, containers, stats };
    });
  }

  private async sample(): Promise<void> {
    if (this.sampling || this.disposed) return;
    this.sampling = true;
    clearTimeout(this.statsTimer);
    const generation = this.generation;
    try {
      if (this.state.get().status === "ready") {
        const samples = await this.client.stats();
        if (generation === this.generation) this.addSamples(samples);
      }
    } catch {
      // The container round reports an unreachable engine; a missed sample needs no message of its own.
    } finally {
      this.sampling = false;
      if (!this.disposed && (this.watchers > 0 || this.backgroundStats)) this.statsTimer = setTimeout(() => void this.sample(), this.pace("stats"));
    }
  }

  private addSamples(samples: Map<string, StatsSample>): void {
    this.state.update((state) => {
      const stats = new Map(state.stats);
      for (const container of state.containers) {
        const sample = samples.get(container.id.slice(0, 12));
        if (sample) stats.set(container.id, [...(stats.get(container.id) ?? []), sample].slice(-STATS_HISTORY));
      }
      return { ...state, stats };
    });
  }

  private async readResources(): Promise<void> {
    const generation = this.generation;
    this.state.update((state) => ({ ...state, resources: { ...state.resources, status: "loading", failure: null } }));
    try {
      const [disk, networks] = await Promise.all([this.client.diskUsage(), this.client.networks()]);
      if (generation !== this.generation) return;
      this.state.update((state) => ({ ...state, resources: { status: "ready", disk, networks, loadedAt: Date.now(), failure: null } }));
    } catch (error) {
      if (generation !== this.generation) return;
      this.state.update((state) => ({ ...state, resources: { ...state.resources, status: "failed", failure: failureFromError(error) } }));
    }
  }
}
