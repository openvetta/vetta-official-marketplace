import { useTranslation } from "@vetta-org/plugin-sdk";
import { MotionSelect, SettingRow, SettingSection } from "@vetta-org/theme-ui/plugin-ui";
import { Button, Input, INPUT_FILL_CLASS } from "@vetta-org/ui";
import { useEffect, useState, type ReactElement, type KeyboardEvent } from "react";
import {
  DEFAULT_RETENTION_DAYS,
  DEFAULT_SAMPLE_INTERVAL_SEC,
  MAX_RETENTION_DAYS,
  MIN_RETENTION_DAYS,
  type ServiceFailure,
  type SettingsResponse,
  type SettingsUpdate,
} from "../../../../service/src/contract";
import { EMPTY_VALUE, formatInteger } from "../../../shared/formatters/metric-formatters";
import { failureText } from "../../../shared/i18n/failure-copy";

const INTERVAL_MINUTES = [1, 5, 15, 30, 60] as const;

interface SettingsTabProps {
  settings: SettingsResponse | null;
  error: ServiceFailure | null;
  saving: boolean;
  onUpdate: (update: SettingsUpdate) => void | Promise<unknown>;
}

export function SettingsTab({ settings, error, saving, onUpdate }: SettingsTabProps): ReactElement {
  const { t, locale } = useTranslation();
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const current = settings?.settings;
  const sampleIntervalSec = current?.sampleIntervalSec ?? DEFAULT_SAMPLE_INTERVAL_SEC;
  const retentionDays = current?.retentionDays ?? DEFAULT_RETENTION_DAYS;
  const dbxMcpPath = current?.dbxMcpPath ?? null;

  const [retentionDraft, setRetentionDraft] = useState(String(retentionDays));
  const [pathDraft, setPathDraft] = useState(dbxMcpPath ?? "");

  useEffect(() => {
    setRetentionDraft(String(retentionDays));
  }, [retentionDays]);

  useEffect(() => {
    setPathDraft(dbxMcpPath ?? "");
  }, [dbxMcpPath]);

  const intervalOptions = INTERVAL_MINUTES.map((minutes) => ({
    value: String(minutes * 60),
    label: t("settings.interval.everyMinutes", { count: minutes }),
  }));
  if (!intervalOptions.some((option) => option.value === String(sampleIntervalSec))) {
    intervalOptions.push({
      value: String(sampleIntervalSec),
      label: t("settings.interval.everyMinutes", {
        count: Math.max(1, Math.round(sampleIntervalSec / 60)),
      }),
    });
  }

  const commitRetention = (): void => {
    const parsed = Number.parseInt(retentionDraft, 10);
    if (!Number.isFinite(parsed)) {
      setRetentionDraft(String(retentionDays));
      return;
    }
    const clamped = Math.min(MAX_RETENTION_DAYS, Math.max(MIN_RETENTION_DAYS, parsed));
    setRetentionDraft(String(clamped));
    if (clamped !== retentionDays) void onUpdate({ retentionDays: clamped });
  };

  const commitPath = (): void => {
    const next = pathDraft.trim() === "" ? null : pathDraft.trim();
    if (next !== dbxMcpPath) void onUpdate({ dbxMcpPath: next });
  };

  const onRetentionKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Enter") {
      event.preventDefault();
      event.currentTarget.blur();
    }
  };

  const onPathKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Enter") {
      event.preventDefault();
      event.currentTarget.blur();
    }
  };

  const estimated = settings?.estimatedDailyCalls ?? null;

  return (
    <div className="flex flex-col gap-2">
      <section aria-label={t("settings.calls.title")} className="mb-4 rounded-2xl bg-card p-5">
        <h2 className="text-[13px] font-medium text-foreground">{t("settings.calls.title")}</h2>
        <p className="mt-2 text-[18px] font-semibold tracking-tight tabular-nums text-foreground">
          {estimated === null
            ? EMPTY_VALUE
            : t("settings.calls.value", { count: formatInteger(estimated, locale) })}
        </p>
        <p className="mt-1.5 max-w-2xl text-[12px] leading-relaxed text-muted-foreground">
          {t("settings.calls.hint")}
        </p>
      </section>

      {error ? (
        <p role="alert" className="mb-3 px-1 text-[12px] text-destructive">
          {failureText(error.code, t)}
        </p>
      ) : null}

      <SettingSection section={{ id: "dbx-observatory-settings", title: t("settings.collectionTitle") }}>
        <SettingRow
          title={t("settings.interval.title")}
          description={t("settings.interval.description")}
          border={false}
        >
          <MotionSelect
            aria-label={t("settings.interval.title")}
            triggerClassName="h-7 min-w-[9rem]"
            value={String(sampleIntervalSec)}
            disabled={saving}
            onValueChange={(value) => {
              const next = Number.parseInt(value, 10);
              if (Number.isFinite(next) && next !== sampleIntervalSec) {
                void onUpdate({ sampleIntervalSec: next });
              }
            }}
            options={intervalOptions}
          />
        </SettingRow>

        <SettingRow
          title={t("settings.retention.title")}
          description={t("settings.retention.description")}
          border={false}
        >
          <div className="flex items-center gap-2">
            <Input
              type="number"
              min={MIN_RETENTION_DAYS}
              max={MAX_RETENTION_DAYS}
              aria-label={t("settings.retention.title")}
              className={`h-7 w-20 text-right text-[12px] ${INPUT_FILL_CLASS}`}
              value={retentionDraft}
              disabled={saving}
              onChange={(event) => setRetentionDraft(event.target.value)}
              onBlur={commitRetention}
              onKeyDown={onRetentionKeyDown}
            />
            <span className="text-[11px] text-muted-foreground">{t("settings.retention.unit")}</span>
          </div>
        </SettingRow>

        <SettingRow title={t("settings.advanced.title")} border={false}>
          <Button
            type="button"
            variant="field"
            size="sm"
            aria-expanded={advancedOpen}
            onClick={() => setAdvancedOpen((open) => !open)}
          >
            <span
              aria-hidden="true"
              className={
                advancedOpen
                  ? "icon-[solar--alt-arrow-up-linear] size-3"
                  : "icon-[solar--alt-arrow-down-linear] size-3"
              }
            />
            {advancedOpen ? t("settings.advanced.hide") : t("settings.advanced.show")}
          </Button>
        </SettingRow>

        {advancedOpen ? (
          <>
            <SettingRow
              title={t("settings.advanced.pathTitle")}
              description={t("settings.advanced.pathDescription")}
              border={false}
            >
              <Input
                aria-label={t("settings.advanced.pathTitle")}
                className={`h-7 w-72 max-w-full text-[12px] ${INPUT_FILL_CLASS}`}
                placeholder={t("settings.advanced.pathPlaceholder")}
                value={pathDraft}
                disabled={saving}
                onChange={(event) => setPathDraft(event.target.value)}
                onBlur={commitPath}
                onKeyDown={onPathKeyDown}
              />
            </SettingRow>
            <p className="px-4 pb-3 text-[11px] leading-relaxed text-muted-foreground">
              {t("settings.advanced.pathDescription")}
            </p>
          </>
        ) : null}
      </SettingSection>
    </div>
  );
}
