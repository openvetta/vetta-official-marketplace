import { z } from "zod";
import { INCIDENT_KINDS, type Incident } from "../../domain/incident-types";
import { MAX_INCIDENTS } from "./incident-detector";

const evidenceSchema = z.object({
  exitCode: z.number().nullable(),
  restartCount: z.number(),
  memoryBytes: z.number().nullable(),
  memoryLimitBytes: z.number().nullable(),
  healthOutput: z.string().nullable(),
  logTail: z.array(z.string())
});

const diagnosisSchema = z.object({
  status: z.enum(["running", "done", "failed"]),
  startedAt: z.number(),
  finishedAt: z.number().nullable(),
  modelKey: z.string().nullable(),
  steps: z.array(z.object({ at: z.number(), tool: z.string(), summary: z.string() })),
  report: z.string(),
  rootCause: z.string(),
  operationIds: z.array(z.string()),
  error: z.string().nullable(),
  tokens: z.number()
});

export const incidentSchema: z.ZodType<Incident> = z.object({
  id: z.string(),
  kind: z.enum(INCIDENT_KINDS),
  containerId: z.string(),
  containerName: z.string(),
  composeProject: z.string().nullable(),
  openedAt: z.number(),
  lastSeenAt: z.number(),
  occurrences: z.number().int().min(1),
  status: z.enum(["open", "resolved", "dismissed"]),
  closedAt: z.number().nullable(),
  evidence: evidenceSchema,
  diagnosis: diagnosisSchema.nullable()
});

export const usageSchema = z.object({
  date: z.string(),
  count: z.number().int().min(0).catch(0),
  consecutiveFailures: z.number().int().min(0).catch(0),
  cooldowns: z.record(z.string(), z.number()).catch({})
});

export interface OncallUsage {
  date: string;
  count: number;
  consecutiveFailures: number;
  cooldowns: Record<string, number>;
}

export function localDate(at: number): string {
  const date = new Date(at);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export interface LoadedIncidents {
  incidents: Incident[];
  /** A diagnosis was left running by the previous session and had to be marked failed. */
  repaired: boolean;
}

export function parseIncidents(raw: unknown, now: number): LoadedIncidents {
  const parsed = z.array(incidentSchema).safeParse(raw ?? []);
  if (!parsed.success) return { incidents: [], repaired: false };
  let repaired = false;
  const incidents = parsed.data.map((incident): Incident => {
    if (incident.diagnosis?.status !== "running") return incident;
    repaired = true;
    return {
      ...incident,
      diagnosis: { ...incident.diagnosis, status: "failed", finishedAt: incident.diagnosis.finishedAt ?? now }
    };
  });
  incidents.sort((left, right) => right.openedAt - left.openedAt);
  return { incidents: incidents.slice(0, MAX_INCIDENTS), repaired };
}

export function parseUsage(raw: unknown, today: string): OncallUsage {
  const parsed = usageSchema.safeParse(raw ?? {});
  if (!parsed.success) return { date: today, count: 0, consecutiveFailures: 0, cooldowns: {} };
  const data = parsed.data;
  if (data.date !== today) return { date: today, count: 0, consecutiveFailures: data.consecutiveFailures, cooldowns: data.cooldowns };
  return data;
}
