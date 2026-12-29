import type { DockerEvent } from "../../../domain/docker-types";

export const EVENT_MERGE_WINDOW_MS = 120_000;
export const NETWORK_COUPLING_MS = 20_000;
export const CRASH_BURST_GAP_MS = 180_000;

const GRACEFUL_EXIT_CODES = new Set([0, 130, 137, 143]);
const LIFECYCLE_ACTIONS = new Set(["die", "start", "restart", "stop", "kill", "oom"]);
const CRASH_ACTIONS = new Set(["die", "start", "restart"]);

export interface EventGroup {
  key: string;
  /** The newest event in the group. */
  event: DockerEvent;
  count: number;
  /** Oldest merged event. */
  firstAt: number;
  lastAt: number;
}

export interface EventMessage {
  key: string;
  params: Record<string, string | number>;
}

export interface EventFeedItem {
  key: string;
  event: DockerEvent;
  count: number;
  firstAt: number;
  lastAt: number;
  message: EventMessage;
  containerName: string | null;
  kind: "event" | "crash-restart";
}

function signature(event: DockerEvent): string {
  return [event.type, event.action, event.detail ?? "", event.exitCode ?? "", event.name].join("|");
}

/**
 * Collapse repeated events for the same container into one row. Events arrive newest first; repeats
 * chain while the gap stays under `windowMs`, even when other actions happen between them, so a
 * container that keeps crashing does not flood the feed.
 */
export function mergeEvents(events: readonly DockerEvent[], windowMs = EVENT_MERGE_WINDOW_MS): EventGroup[] {
  const ordered = [...events].sort((left, right) => right.at - left.at);
  const groups: EventGroup[] = [];
  const active = new Map<string, EventGroup>();
  for (const event of ordered) {
    const key = signature(event);
    const current = active.get(key);
    if (current && current.firstAt - event.at <= windowMs) {
      current.count += 1;
      current.firstAt = event.at;
    } else {
      const group: EventGroup = { key: event.key, event, count: 1, firstAt: event.at, lastAt: event.at };
      groups.push(group);
      active.set(key, group);
    }
  }
  return groups.sort((left, right) => right.event.at - left.event.at);
}

function isLifecycleEvent(event: DockerEvent): boolean {
  return event.type === "container" && LIFECYCLE_ACTIONS.has(event.action);
}

/** Network connect/disconnect events belong to a container start/stop; hide them when that happens. */
function suppressCoupledNetworkEvents(events: readonly DockerEvent[]): DockerEvent[] {
  const lifecycleTimes = new Map<string, number[]>();
  for (const event of events) {
    if (!isLifecycleEvent(event)) continue;
    const id = event.actorId || event.name;
    if (!id) continue;
    const times = lifecycleTimes.get(id);
    if (times) times.push(event.at);
    else lifecycleTimes.set(id, [event.at]);
  }
  return events.filter((event) => {
    if (event.type !== "network" || (event.action !== "connect" && event.action !== "disconnect")) return true;
    const containerId = event.attributes.container;
    if (!containerId) return true;
    const times = lifecycleTimes.get(containerId);
    if (!times?.length) return true;
    return !times.some((at) => Math.abs(at - event.at) <= NETWORK_COUPLING_MS);
  });
}

interface CrashBurst {
  events: DockerEvent[];
  dies: DockerEvent[];
}

function findCrashBursts(events: readonly DockerEvent[]): CrashBurst[] {
  const byContainer = new Map<string, DockerEvent[]>();
  for (const event of events) {
    if (event.type !== "container" || !CRASH_ACTIONS.has(event.action)) continue;
    const id = event.actorId || event.name;
    const list = byContainer.get(id);
    if (list) list.push(event);
    else byContainer.set(id, [event]);
  }
  const bursts: CrashBurst[] = [];
  for (const list of byContainer.values()) {
    const ordered = [...list].sort((left, right) => right.at - left.at);
    let current: DockerEvent[] = [];
    const flush = (): void => {
      if (!current.length) return;
      const dies = current.filter((event) => event.action === "die");
      const starts = current.filter((event) => event.action === "start" || event.action === "restart");
      const crashed = dies.some((event) => event.exitCode === null || !GRACEFUL_EXIT_CODES.has(event.exitCode));
      if (dies.length >= 1 && starts.length >= 1 && (crashed || dies.length >= 2)) bursts.push({ events: current, dies });
      current = [];
    };
    for (const event of ordered) {
      if (current.length && current[current.length - 1]!.at - event.at > CRASH_BURST_GAP_MS) flush();
      current.push(event);
    }
    flush();
  }
  return bursts;
}

function crashMessage(name: string, count: number, code: number | null): EventMessage {
  if (count > 1) {
    return code === null
      ? { key: "overview.events.crashRestartRepeatedNoCode", params: { name, count } }
      : { key: "overview.events.crashRestartRepeated", params: { name, count, code } };
  }
  return code === null
    ? { key: "overview.events.crashRestartNoCode", params: { name } }
    : { key: "overview.events.crashRestart", params: { name, code } };
}

function containerNameOf(event: DockerEvent, resolveContainer?: (id: string) => string | undefined): string | null {
  if (event.type === "container") return event.name || null;
  if (event.type === "network") {
    const id = event.attributes.container;
    return id ? resolveContainer?.(id) ?? null : null;
  }
  return null;
}

/**
 * Build the event rows the overview shows: network churn around a start/stop is dropped, repeated
 * crash-and-restart cycles become one row, and other repeated events are merged.
 */
export function buildEventFeed(events: readonly DockerEvent[], resolveContainer?: (id: string) => string | undefined): EventFeedItem[] {
  const filtered = suppressCoupledNetworkEvents(events);
  const bursts = findCrashBursts(filtered);
  const absorbed = new Set<string>();
  const crashItems: EventFeedItem[] = bursts.map((burst) => {
    for (const event of burst.events) absorbed.add(event.key);
    const newest = burst.events[0]!;
    const oldest = burst.events[burst.events.length - 1]!;
    const latestDie = burst.dies[0]!;
    const count = burst.dies.length;
    const code = latestDie.exitCode;
    const name = latestDie.name || newest.name;
    return {
      key: `crash:${name}:${oldest.at}:${newest.at}`,
      event: newest,
      count,
      firstAt: oldest.at,
      lastAt: newest.at,
      message: crashMessage(name, count, code),
      containerName: newest.name || null,
      kind: "crash-restart"
    };
  });
  const remaining = filtered.filter((event) => !absorbed.has(event.key));
  const normalItems: EventFeedItem[] = mergeEvents(remaining).map((group) => ({
    key: group.key,
    event: group.event,
    count: group.count,
    firstAt: group.firstAt,
    lastAt: group.lastAt,
    message: eventMessage(group.event, resolveContainer),
    containerName: containerNameOf(group.event, resolveContainer),
    kind: "event"
  }));
  return [...crashItems, ...normalItems].sort((left, right) => right.lastAt - left.lastAt || right.event.at - left.event.at);
}

export function eventMessage(event: DockerEvent, resolveContainer?: (id: string) => string | undefined): EventMessage {
  const name = event.name;
  switch (event.action) {
    case "die":
      return event.exitCode === null
        ? { key: "overview.events.exited", params: { name } }
        : { key: "overview.events.died", params: { name, code: event.exitCode } };
    case "start": return { key: "overview.events.started", params: { name } };
    case "restart": return { key: "overview.events.restarted", params: { name } };
    case "stop": return { key: "overview.events.stopped", params: { name } };
    case "kill": return { key: "overview.events.killed", params: { name } };
    case "oom": return { key: "overview.events.oom", params: { name } };
    case "create": return { key: "overview.events.created", params: { name } };
    case "destroy": return { key: "overview.events.destroyed", params: { name } };
    case "pause": return { key: "overview.events.paused", params: { name } };
    case "unpause": return { key: "overview.events.unpaused", params: { name } };
    case "rename": return { key: "overview.events.renamed", params: { name } };
    case "update": return { key: "overview.events.updated", params: { name } };
    case "connect":
    case "disconnect": {
      if (event.type === "network") {
        const containerId = event.attributes.container ?? "";
        const containerName = (containerId && resolveContainer?.(containerId)) || containerId.slice(0, 12) || event.name;
        return {
          key: event.action === "connect" ? "overview.events.networkConnected" : "overview.events.networkDisconnected",
          params: { name: containerName, network: event.name }
        };
      }
      return { key: event.action === "connect" ? "overview.events.connected" : "overview.events.disconnected", params: { name } };
    }
    case "pull": return { key: "overview.events.pulled", params: { name } };
    case "delete": return { key: "overview.events.deleted", params: { name } };
    case "health_status":
      if (event.detail === "healthy") return { key: "overview.events.healthy", params: { name } };
      if (event.detail === "unhealthy") return { key: "overview.events.unhealthy", params: { name } };
      if (event.detail === "starting") return { key: "overview.events.healthStarting", params: { name } };
      break;
  }
  return { key: "overview.events.other", params: { name, action: event.detail ? `${event.action} (${event.detail})` : event.action } };
}
