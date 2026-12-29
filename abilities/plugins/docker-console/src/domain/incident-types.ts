import type { ReadableState } from "../shared/state/observable";

export const INCIDENT_KINDS = ["crash-loop", "unexpected-exit", "out-of-memory", "unhealthy", "memory-pressure"] as const;
export type IncidentKind = (typeof INCIDENT_KINDS)[number];

/** Something went wrong with a container and needs a look. */
export interface Incident {
  id: string;
  kind: IncidentKind;
  containerId: string;
  containerName: string;
  composeProject: string | null;
  openedAt: number;
  /** Last time the same problem was seen again. */
  lastSeenAt: number;
  occurrences: number;
  /** `dismissed` by the user, `resolved` when the container recovered on its own or after a fix. */
  status: "open" | "resolved" | "dismissed";
  closedAt: number | null;
  /** What was measured when it happened, secrets removed. */
  evidence: {
    exitCode: number | null;
    restartCount: number;
    memoryBytes: number | null;
    memoryLimitBytes: number | null;
    healthOutput: string | null;
    logTail: string[];
  };
  diagnosis: IncidentDiagnosis | null;
}

export interface IncidentDiagnosis {
  status: "running" | "done" | "failed";
  startedAt: number;
  finishedAt: number | null;
  modelKey: string | null;
  /** What it looked at, in order, so the conclusion can be checked. */
  steps: Array<{ at: number; tool: string; summary: string }>;
  /** Markdown. */
  report: string;
  rootCause: string;
  /** Operations it ran or asked for; details are in `OperationGate.records`. */
  operationIds: string[];
  error: string | null;
  tokens: number;
}

/** The part of the watch the rest of the plugin uses. */
export interface IncidentDesk {
  /** Newest first. */
  readonly incidents: ReadableState<readonly Incident[]>;
  /** Look into it with the user's model, whatever the watch mode. */
  diagnose(incidentId: string): Promise<void>;
  dismiss(incidentId: string): void;
}
