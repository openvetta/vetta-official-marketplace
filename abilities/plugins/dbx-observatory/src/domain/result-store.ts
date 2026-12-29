import type { StatementResult } from "../../service/src/contract";

const MAX_CALLS = 40;

/**
 * Full results and card layout for this app run, by tool call. Conversation cards unmount while
 * scrolling, and the saved tool result only holds a preview. Nothing here is written to disk.
 */
export class ResultStore {
  private readonly results = new Map<string, { sql: string; result: StatementResult }>();
  private readonly views = new Map<string, unknown>();

  get(callId: string): { sql: string; result: StatementResult } | undefined {
    return this.results.get(callId);
  }

  set(callId: string, sql: string, result: StatementResult): void {
    this.results.delete(callId);
    this.results.set(callId, { sql, result });
    if (this.results.size > MAX_CALLS) this.results.delete(this.results.keys().next().value!);
  }

  view<T>(key: string): T | undefined {
    return this.views.get(key) as T | undefined;
  }

  setView(key: string, view: unknown): void {
    this.views.set(key, view);
  }
}
