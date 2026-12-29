import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Sampler } from "../src/sampler";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

async function microtasks(times = 5) {
  for (let index = 0; index < times; index += 1) await Promise.resolve();
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

describe("sampler", () => {
  it("runs at most two connections at once and never overlaps one connection", async () => {
    let clock = 0;
    const pending = new Map<string, ReturnType<typeof deferred<boolean>>>();
    const started: string[] = [];
    let active = 0;
    let maxActive = 0;
    const perConnection = new Map<string, number>();
    const sampler = new Sampler({
      clock: () => clock,
      maxConcurrent: 2,
      startupStaggerMs: 0,
      getIntervalSec: () => 300,
      onCollect: async (id) => {
        started.push(id);
        perConnection.set(id, (perConnection.get(id) ?? 0) + 1);
        active += 1;
        maxActive = Math.max(maxActive, active);
        const gate = deferred<boolean>();
        pending.set(id, gate);
        const result = await gate.promise;
        active -= 1;
        return result;
      },
    });
    sampler.setConnections(["a", "b", "c", "d"]);
    sampler.start();
    await microtasks();
    expect(maxActive).toBe(2);
    expect(new Set(started)).toEqual(new Set(["a", "b"]));
    pending.get("a")!.resolve(true);
    pending.get("b")!.resolve(true);
    await microtasks();
    expect(started).toHaveLength(4);
    expect(maxActive).toBe(2);
    for (const count of perConnection.values()) expect(count).toBeLessThanOrEqual(1);
    pending.get("c")!.resolve(true);
    pending.get("d")!.resolve(true);
    await microtasks();
    sampler.stop();
  });

  it("staggers connections after startup", async () => {
    let clock = 0;
    const calls: number[] = [];
    const sampler = new Sampler({
      clock: () => clock,
      startupStaggerMs: 1_000,
      getIntervalSec: () => 300,
      onCollect: async () => {
        calls.push(clock);
        return true;
      },
    });
    sampler.setConnections(["a", "b", "c"]);
    sampler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual([0]);
    clock += 1_000;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls).toEqual([0, 1_000]);
    clock += 1_000;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls).toEqual([0, 1_000, 2_000]);
    sampler.stop();
  });

  it("catches up once after a long sleep and keeps the normal cadence", async () => {
    let clock = 0;
    let count = 0;
    const sampler = new Sampler({
      clock: () => clock,
      startupStaggerMs: 0,
      getIntervalSec: () => 300,
      onCollect: async () => {
        count += 1;
        return true;
      },
    });
    sampler.setConnections(["a"]);
    sampler.start();
    await microtasks();
    expect(count).toBe(1);
    clock += 300_000;
    await vi.advanceTimersByTimeAsync(300_000);
    expect(count).toBe(2);
    // Simulate the computer sleeping for one hour: wall clock jumps, timer fires late.
    clock += 3_600_000;
    await vi.advanceTimersByTimeAsync(300_000);
    expect(count).toBe(3);
    await vi.advanceTimersByTimeAsync(299_000);
    expect(count).toBe(3);
    clock += 300_000;
    await vi.advanceTimersByTimeAsync(300_000);
    expect(count).toBe(4);
    sampler.stop();
  });

  it("backs off consecutive failures up to 30 minutes and recovers on success", async () => {
    let clock = 0;
    let result = false;
    const calls: number[] = [];
    const sampler = new Sampler({
      clock: () => clock,
      startupStaggerMs: 0,
      maxFailureBackoffMs: 30 * 60_000,
      getIntervalSec: () => 300,
      onCollect: async () => {
        calls.push(clock);
        return result;
      },
    });
    const advance = async (ms: number) => {
      clock += ms;
      await vi.advanceTimersByTimeAsync(ms);
    };
    sampler.setConnections(["a"]);
    sampler.start();
    await microtasks();
    expect(calls).toEqual([0]);
    await advance(599_999);
    expect(calls).toEqual([0]);
    await advance(1);
    expect(calls).toEqual([0, 600_000]);
    await advance(1_200_000);
    expect(calls).toEqual([0, 600_000, 1_800_000]);
    await advance(1_799_999);
    expect(calls).toHaveLength(3);
    await advance(1);
    expect(calls).toEqual([0, 600_000, 1_800_000, 3_600_000]);
    result = true;
    await advance(1_800_000);
    expect(calls.at(-1)).toBe(5_400_000);
    await advance(300_000);
    expect(calls.at(-1)).toBe(5_700_000);
    sampler.stop();
  });

  it("stops scheduling a connection as soon as it is disabled", async () => {
    let clock = 0;
    const calls: string[] = [];
    const sampler = new Sampler({
      clock: () => clock,
      startupStaggerMs: 0,
      getIntervalSec: () => 300,
      onCollect: async (id) => {
        calls.push(id);
        return true;
      },
    });
    sampler.setConnections(["a", "b"]);
    sampler.start();
    await microtasks();
    expect(calls.sort()).toEqual(["a", "b"]);
    sampler.setConnections(["a"]);
    const before = calls.length;
    clock += 300_000;
    await vi.advanceTimersByTimeAsync(300_000);
    expect(calls.slice(before)).toEqual(["a"]);
    sampler.stop();
  });

  it("merges manual collection with an in-flight round", async () => {
    let clock = 0;
    const gates: Array<ReturnType<typeof deferred<boolean>>> = [];
    const sampler = new Sampler({
      clock: () => clock,
      startupStaggerMs: 0,
      getIntervalSec: () => 300,
      onCollect: async () => {
        const gate = deferred<boolean>();
        gates.push(gate);
        return gate.promise;
      },
    });
    sampler.setConnections(["a"]);
    sampler.start();
    await microtasks();
    expect(gates).toHaveLength(1);
    const merged = sampler.collectNow("a");
    expect(gates).toHaveLength(1);
    gates[0]!.resolve(true);
    await expect(merged).resolves.toEqual([true]);
    await microtasks();
    const second = sampler.collectNow("a");
    await microtasks();
    expect(gates).toHaveLength(2);
    gates[1]!.resolve(true);
    await expect(second).resolves.toEqual([true]);
    sampler.stop();
  });
});
