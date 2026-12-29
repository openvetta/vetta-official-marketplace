import { useTranslation, type PluginScheduleStatus } from "@vetta-org/plugin-sdk";
import { MotionSelect, SettingRow, SettingSection } from "@vetta-org/theme-ui/plugin-ui";
import { Button, Switch } from "@vetta-org/ui";
import {
  DEFAULT_DAILY_TIME,
  SCHEDULE_INTERVAL_HOURS,
  type ScheduleSetting,
  type ScheduleTaskKey,
} from "../../../domain/schedule-settings";
import { DailyTimeInput } from "./daily-time-input";

const DAILY_VALUE = "daily";

export interface ScheduleTaskSectionProps {
  taskKey: ScheduleTaskKey;
  setting: ScheduleSetting;
  status?: PluginScheduleStatus;
  onChange: (setting: ScheduleSetting) => void;
  onRunNow: () => void;
}

export function ScheduleTaskSection({ taskKey, setting, status, onChange, onRunNow }: ScheduleTaskSectionProps) {
  const { t, locale } = useTranslation();
  const label = t(`schedule.${taskKey}Label`);
  const { timing } = setting;

  // The plugin detail page has its own switch, which a plugin can read but not change.
  const disabledByHost = status?.disabled === true;
  const active = setting.enabled && !disabledByHost;
  const running = status?.state === "running";

  const formatTime = (at: number) =>
    new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(at);

  const hours: number[] = [...SCHEDULE_INTERVAL_HOURS];
  if (timing.kind === "every" && !hours.includes(timing.hours)) hours.push(timing.hours);
  const options = [
    ...hours
      .sort((a, b) => a - b)
      .map((value) => ({
        value: String(value),
        label:
          value === 1
            ? t("schedule.everyHour")
            : value > 24 && value % 24 === 0
              ? t("schedule.everyDays", { count: value / 24 })
              : t("schedule.everyHours", { count: value }),
      })),
    { value: DAILY_VALUE, label: t("schedule.dailyAt") },
  ];

  const autoRunNote = disabledByHost
    ? t("schedule.disabledByHost")
    : active && status?.nextRunAt
      ? t("schedule.nextRun", { time: formatTime(status.nextRunAt) })
      : null;

  const lastRunNote = running
    ? (status.progress?.message ?? t("schedule.running"))
    : status?.lastRunAt && status.lastStatus
      ? `${t(`schedule.last.${status.lastStatus}`)} · ${formatTime(status.lastRunAt)}`
      : t("schedule.neverRun");

  return (
    <SettingSection section={{ id: `schedule-${taskKey}` }} title={label} description={t(`schedule.${taskKey}Desc`)}>
      <SettingRow title={t("schedule.autoRun")}>
        <div className="flex items-center gap-3">
          {autoRunNote ? <span className="text-[12px] text-muted-foreground tabular-nums">{autoRunNote}</span> : null}
          <Switch
            checked={active}
            disabled={disabledByHost}
            onCheckedChange={(enabled) => onChange({ ...setting, enabled })}
            aria-label={`${label} ${t("schedule.autoRun")}`}
          />
        </div>
      </SettingRow>
      <SettingRow title={t("schedule.frequency")}>
        <div className="flex items-center gap-2">
          <MotionSelect
            aria-label={`${label} ${t("schedule.frequency")}`}
            value={timing.kind === "daily" ? DAILY_VALUE : String(timing.hours)}
            disabled={!active}
            triggerClassName="min-w-[9rem]"
            onValueChange={(next) =>
              onChange({
                ...setting,
                timing:
                  next === DAILY_VALUE
                    ? { kind: "daily", time: timing.kind === "daily" ? timing.time : DEFAULT_DAILY_TIME }
                    : { kind: "every", hours: Number(next) },
              })
            }
            options={options}
          />
          {timing.kind === "daily" ? (
            <DailyTimeInput
              key={timing.time}
              value={timing.time}
              disabled={!active}
              label={`${label} ${t("schedule.dailyTime")}`}
              onCommit={(time) => onChange({ ...setting, timing: { kind: "daily", time } })}
            />
          ) : null}
        </div>
      </SettingRow>
      <SettingRow title={t("schedule.lastRun")} border={false}>
        <div className="flex min-w-0 items-center gap-3">
          <span
            className="min-w-0 truncate text-[12px] text-muted-foreground tabular-nums"
            title={status?.lastError ?? undefined}
          >
            {lastRunNote}
          </span>
          <Button
            type="button"
            variant="field"
            size="xs"
            disabled={running}
            aria-label={`${label} ${t("schedule.runNow")}`}
            onClick={onRunNow}
          >
            {t("schedule.runNow")}
          </Button>
        </div>
      </SettingRow>
    </SettingSection>
  );
}
