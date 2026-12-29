import type { DbxConnection } from "../../service/src/contract";
import type { SqlRisk } from "./sql-text";

export interface WriteRequest {
  callId: string;
  connection: DbxConnection;
  database: string | null;
  sql: string;
  reason: string;
  risks: SqlRisk[];
}

export type WriteDecision = { kind: "run"; sql: string } | { kind: "rejected" } | { kind: "cancelled" };

export interface WriteEntry {
  request: WriteRequest;
  phase: "waiting" | "running";
  sql: string;
}

/** Holds writes until the user decides in the conversation. Nothing runs without a "run" decision. */
export class ApprovalGate {
  private readonly entries = new Map<string, WriteEntry>();
  private readonly resolvers = new Map<string, (decision: WriteDecision) => void>();
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get(callId: string): WriteEntry | undefined {
    return this.entries.get(callId);
  }

  ask(request: WriteRequest): Promise<WriteDecision> {
    this.set({ request, phase: "waiting", sql: request.sql });
    return new Promise((resolve) => this.resolvers.set(request.callId, resolve));
  }

  /** Only the first decision counts, so a double click cannot run a write twice. */
  decide(callId: string, decision: WriteDecision): void {
    const resolve = this.resolvers.get(callId);
    const entry = this.entries.get(callId);
    if (!resolve || !entry) return;
    this.resolvers.delete(callId);
    if (decision.kind === "run") this.set({ ...entry, phase: "running", sql: decision.sql });
    else this.finish(callId);
    resolve(decision);
  }

  /** Shows a write that needs no question as running. */
  begin(request: WriteRequest): void {
    this.set({ request, phase: "running", sql: request.sql });
  }

  finish(callId: string): void {
    this.entries.delete(callId);
    this.emit();
  }

  cancelAll(): void {
    for (const callId of [...this.resolvers.keys()]) this.decide(callId, { kind: "cancelled" });
  }

  private set(entry: WriteEntry): void {
    this.entries.set(entry.request.callId, entry);
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}
