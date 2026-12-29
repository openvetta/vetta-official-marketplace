export interface SamplerOptions {
  clock?: () => number;
  maxConcurrent?: number;
  startupStaggerMs?: number;
  maxFailureBackoffMs?: number;
  getIntervalSec: () => number;
  /** Runs one collection round for a connection; returns true on success. */
  onCollect: (connectionId: string) => Promise<boolean>;
}

interface Entry {
  id: string;
  nextDueAt: number;
  running: Promise<boolean> | null;
  failureCount: number;
}

export interface SamplerStatus {
  lastRoundAt: number | null;
  nextRoundAt: number | null;
}

/**
 * Slot-limited, per-connection scheduler.
 * - one round per connection at a time; at most `maxConcurrent` connections run together
 * - new connections are staggered after startup
 * - a wake after sleep runs each due connection once, then schedules from the wake time
 * - consecutive failures back off exponentially, capped at 30 minutes
 * - manual collection merges with an in-flight round and never launches a duplicate query
 */
export class Sampler {
  private readonly clock: () => number;
  private readonly maxConcurrent: number;
  private readonly startupStaggerMs: number;
  private readonly maxFailureBackoffMs: number;
  private readonly entries = new Map<string, Entry>();
  private readonly waiters: Array<() => void> = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active = 0;
  private started = false;
  private disposed = false;
  lastRoundAt: number | null = null;

  constructor(private readonly options: SamplerOptions) {
    this.clock = options.clock ?? Date.now;
    this.maxConcurrent = Math.max(1, options.maxConcurrent ?? 2);
    this.startupStaggerMs = Math.max(0, options.startupStaggerMs ?? 2_000);
    this.maxFailureBackoffMs = Math.max(1_000, options.maxFailureBackoffMs ?? 30 * 60_000);
  }

  start(): void {
    if (this.disposed || this.started) return;
    this.started = true;
    this.pump();
    this.scheduleTick();
  }

  stop(): void {
    this.disposed = true;
    this.started = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.entries.clear();
    for (const wake of this.waiters.splice(0)) wake();
  }

  /** Replaces the scheduled connection set. Existing entries keep their timers and backoff. */
  setConnections(ids: readonly string[]): void {
    if (this.disposed) return;
    const desired = new Set(ids);
    for (const id of [...this.entries.keys()]) {
      if (!desired.has(id)) this.entries.delete(id);
    }
    const now = this.clock();
    let newIndex = 0;
    for (const id of desired) {
      if (this.entries.has(id)) continue;
      this.entries.set(id, {
        id,
        nextDueAt: now + newIndex * this.startupStaggerMs,
        running: null,
        failureCount: 0,
      });
      newIndex += 1;
    }
    this.pump();
    this.scheduleTick();
  }

  /** Applies an interval change immediately to connections that are not running. */
  onSettingsChanged(): void {
    if (this.disposed) return;
    const now = this.clock();
    const intervalMs = this.options.getIntervalSec() * 1_000;
    for (const entry of this.entries.values()) {
      if (entry.running) continue;
      entry.nextDueAt = Math.min(entry.nextDueAt, now + intervalMs);
    }
    this.pump();
    this.scheduleTick();
  }

  noteRoundAt(timestamp: number | null): void {
    if (timestamp !== null) this.lastRoundAt = timestamp;
  }

  status(): SamplerStatus {
    let nextRoundAt: number | null = null;
    for (const entry of this.entries.values()) {
      if (entry.running) continue;
      if (nextRoundAt === null || entry.nextDueAt < nextRoundAt) nextRoundAt = entry.nextDueAt;
    }
    return { lastRoundAt: this.lastRoundAt, nextRoundAt };
  }

  /** Collects one connection (or all scheduled connections) now; merges with in-flight rounds. */
  async collectNow(connectionId?: string): Promise<boolean[]> {
    if (this.disposed) return [];
    if (connectionId !== undefined) {
      const entry = this.entries.get(connectionId);
      if (!entry) return [false];
      return [await this.collectEntry(entry)];
    }
    const entries = [...this.entries.values()];
    return Promise.all(entries.map((entry) => this.collectEntry(entry)));
  }

  private intervalMs(): number {
    return Math.max(1, this.options.getIntervalSec()) * 1_000;
  }

  private backoffDelayMs(failureCount: number): number {
    const intervalMs = this.intervalMs();
    const cap = Math.max(intervalMs, this.maxFailureBackoffMs);
    return Math.min(intervalMs * 2 ** Math.max(1, failureCount), cap);
  }

  private acquireSlot(): Promise<void> {
    if (this.active < this.maxConcurrent) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.waiters.push(resolve);
    });
  }

  private releaseSlot(): void {
    const next = this.waiters.shift();
    if (next) next();
    else this.active = Math.max(0, this.active - 1);
  }

  private collectEntry(entry: Entry): Promise<boolean> {
    if (entry.running) return entry.running;
    const run = (async (): Promise<boolean> => {
      await this.acquireSlot();
      if (this.disposed || this.entries.get(entry.id) !== entry) {
        this.releaseSlot();
        entry.running = null;
        this.pump();
        this.scheduleTick();
        return false;
      }
      let ok = false;
      try {
        ok = await this.options.onCollect(entry.id);
      } catch {
        ok = false;
      }
      this.releaseSlot();
      if (this.disposed || this.entries.get(entry.id) !== entry) {
        entry.running = null;
        this.pump();
        this.scheduleTick();
        return false;
      }
      const now = this.clock();
      this.lastRoundAt = now;
      if (ok) {
        entry.failureCount = 0;
        entry.nextDueAt = now + this.intervalMs();
      } else {
        entry.failureCount += 1;
        entry.nextDueAt = now + this.backoffDelayMs(entry.failureCount);
      }
      entry.running = null;
      this.pump();
      this.scheduleTick();
      return ok;
    })();
    entry.running = run;
    return run;
  }

  private pump(): void {
    if (!this.started || this.disposed) return;
    const now = this.clock();
    const due = [...this.entries.values()]
      .filter((entry) => !entry.running && entry.nextDueAt <= now)
      .sort((left, right) => left.nextDueAt - right.nextDueAt);
    for (const entry of due) {
      if (this.active >= this.maxConcurrent) break;
      void this.collectEntry(entry);
    }
  }

  private scheduleTick(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.started || this.disposed) return;
    if (this.active >= this.maxConcurrent) return;
    const now = this.clock();
    let earliest: number | null = null;
    for (const entry of this.entries.values()) {
      if (entry.running) continue;
      if (earliest === null || entry.nextDueAt < earliest) earliest = entry.nextDueAt;
    }
    if (earliest === null) return;
    const delay = Math.max(0, earliest - now);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.pump();
      this.scheduleTick();
    }, delay);
  }
}
