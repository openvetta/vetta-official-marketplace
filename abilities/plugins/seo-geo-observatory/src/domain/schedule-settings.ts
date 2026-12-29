import type { PluginScheduleTask } from "@vetta-org/plugin-sdk";
import { z } from "zod";

export const SCHEDULE_TASK_KEYS = ["audit", "refresh"] as const;
export type ScheduleTaskKey = (typeof SCHEDULE_TASK_KEYS)[number];

/** Interval choices offered in the workbench; the host accepts 5 minutes to 31 days. */
export const SCHEDULE_INTERVAL_HOURS = [1, 3, 6, 12, 24, 72, 168] as const;
export const DEFAULT_DAILY_TIME = "09:00";

const DAILY_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export const ScheduleSettingSchema = z.object({
  enabled: z.boolean(),
  timing: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("every"), hours: z.number().int().min(1).max(744) }),
    z.object({ kind: z.literal("daily"), time: z.string().regex(DAILY_TIME_PATTERN) }),
  ]),
});

/** An unreadable setting falls back to its default instead of rejecting the whole persisted state. */
export const ScheduleSettingsSchema = z
  .object({
    audit: ScheduleSettingSchema.optional().catch(undefined),
    refresh: ScheduleSettingSchema.optional().catch(undefined),
  })
  .catch({});

export type ScheduleSetting = z.infer<typeof ScheduleSettingSchema>;
export type ScheduleTiming = ScheduleSetting["timing"];
export type ScheduleSettings = Partial<Record<ScheduleTaskKey, ScheduleSetting>>;

const DEFAULT_SETTINGS: Record<ScheduleTaskKey, ScheduleSetting> = {
  audit: { enabled: true, timing: { kind: "every", hours: 6 } },
  refresh: { enabled: true, timing: { kind: "every", hours: 12 } },
};

export function resolveScheduleSetting(settings: ScheduleSettings, key: ScheduleTaskKey): ScheduleSetting {
  return settings[key] ?? DEFAULT_SETTINGS[key];
}

export function isDailyTime(value: string): boolean {
  return DAILY_TIME_PATTERN.test(value);
}

/** Without a trigger the host never starts the task by itself; `runNow()` keeps working. */
export function toScheduleTrigger(setting: ScheduleSetting): Pick<PluginScheduleTask, "every" | "cron"> {
  if (!setting.enabled) return {};
  if (setting.timing.kind === "every") return { every: { hours: setting.timing.hours } };
  const [hour, minute] = setting.timing.time.split(":").map(Number);
  return { cron: `${minute} ${hour} * * *` };
}
