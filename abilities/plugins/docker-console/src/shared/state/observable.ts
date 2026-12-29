import { useSyncExternalStore } from "react";

/** A value that React components and plain code can both follow. Values are replaced, never mutated. */
export class Observable<T> {
  private readonly listeners = new Set<() => void>();

  constructor(private value: T) {}

  readonly get = (): T => this.value;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  set(value: T): void {
    if (Object.is(value, this.value)) return;
    this.value = value;
    for (const listener of [...this.listeners]) listener();
  }

  update(change: (value: T) => T): void {
    this.set(change(this.value));
  }
}

export interface ReadableState<T> {
  get(): T;
  subscribe(listener: () => void): () => void;
}

export function useObservable<T>(state: ReadableState<T>): T {
  return useSyncExternalStore(state.subscribe, state.get);
}
