import { useSyncExternalStore } from "react";
import { useTranslation } from "@vetta-org/plugin-sdk";
import {
  resolveScheduleSetting,
  SCHEDULE_TASK_KEYS,
  type ScheduleSetting,
  type ScheduleSettings,
  type ScheduleTaskKey,
} from "../../../domain/schedule-settings";
import type { ObservatorySchedules } from "../../../services/observatory-scheduler";
import { ScheduleTaskSection } from "./schedule-task-section";

export interface SchedulesWorkspaceProps {
  schedules: ObservatorySchedules;
  settings: ScheduleSettings;
  siteCount: number;
  onChange: (key: ScheduleTaskKey, setting: ScheduleSetting) => void;
  onRunNow: (key: ScheduleTaskKey) => void;
}

export function SchedulesWorkspace({ schedules, settings, siteCount, onChange, onRunNow }: SchedulesWorkspaceProps) {
  const { t } = useTranslation();
  const statuses = useSyncExternalStore(schedules.subscribe, schedules.getStatuses);

  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <h1 className="text-[20px] font-semibold tracking-tight text-foreground">{t("tabs.schedules")}</h1>
        <p className="text-[12px] text-muted-foreground">
          {siteCount > 0 ? t("schedule.subtitle", { count: siteCount }) : t("schedule.noSites")}
        </p>
      </header>
      <div>
        {SCHEDULE_TASK_KEYS.map((key) => (
          <ScheduleTaskSection
            key={key}
            taskKey={key}
            setting={resolveScheduleSetting(settings, key)}
            status={statuses[key]}
            onChange={(setting) => onChange(key, setting)}
            onRunNow={() => onRunNow(key)}
          />
        ))}
      </div>
    </div>
  );
}
