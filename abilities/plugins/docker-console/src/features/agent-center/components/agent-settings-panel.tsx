import { ModelPicker, useTranslation } from "@vetta-org/plugin-sdk";
import { MotionSelect } from "@vetta-org/theme-ui/plugin-ui";
import { Button, Stepper, Switch } from "@vetta-org/ui";
import type { ReactElement, ReactNode } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import { ONCALL_MODES, type ConsoleSettings } from "../../../domain/console-settings";
import type { ContainerSummary } from "../../../domain/docker-types";
import { SectionHeading } from "../../../shared/components/section-heading";
import { ProtectedContainersPicker } from "./protected-containers-picker";

function SettingBlock({ title, description, children, stacked = false }: { title: string; description?: string; children: ReactNode; stacked?: boolean }): ReactElement {
  if (stacked) {
    return (
      <div className="flex flex-col gap-1.5 py-3">
        <span className="text-[13px] font-medium text-foreground">{title}</span>
        {children}
        {description ? <p className="text-[11.5px] leading-relaxed text-muted-foreground">{description}</p> : null}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1.5 py-3">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] font-medium text-foreground">{title}</span>
        <div className="shrink-0">{children}</div>
      </div>
      {description ? <p className="text-[11.5px] leading-relaxed text-muted-foreground">{description}</p> : null}
    </div>
  );
}

export function AgentSettingsPanel({ deck, settings, containers, dockerStatus }: {
  deck: ConsoleDeck;
  settings: ConsoleSettings;
  containers: readonly ContainerSummary[];
  dockerStatus?: "loading" | "ready" | "unavailable";
}): ReactElement {
  const { t } = useTranslation();

  return (
    <section>
      <SectionHeading title={t("agent.settings.title")} />
      <div className="pt-1">
        <SettingBlock stacked title={t("agent.settings.oncall.title")} description={`${t(`agent.settings.oncall.${settings.oncallMode}.desc`)} ${t("agent.settings.oncall.note")}`}>
          <MotionSelect
            value={settings.oncallMode}
            onValueChange={(value) => void deck.settings.update({ oncallMode: value as ConsoleSettings["oncallMode"] })}
            options={ONCALL_MODES.map((mode) => ({ value: mode, label: t(`agent.settings.oncall.${mode}`) }))}
            aria-label={t("agent.settings.oncall.title")}
            triggerClassName="w-full"
          />
        </SettingBlock>

        <SettingBlock stacked title={t("agent.settings.model.title")} description={t("agent.settings.model.desc")}>
          <ModelPicker
            value={settings.oncallModel}
            onChange={(modelKey) => void deck.settings.update({ oncallModel: modelKey })}
            emptyOption={{ label: t("agent.settings.model.follow") }}
            ariaLabel={t("agent.settings.model.title")}
            className="w-full"
          />
        </SettingBlock>

        <SettingBlock title={t("agent.settings.limit.title")} description={t("agent.settings.limit.desc")}>
          <Stepper
            value={settings.oncallDailyLimit}
            onValueChange={(value) => void deck.settings.update({ oncallDailyLimit: value })}
            min={1}
            max={200}
            size="sm"
            suffix={t("agent.settings.limit.suffix")}
            labels={{ increase: t("agent.stepper.increase"), decrease: t("agent.stepper.decrease") }}
            aria-label={t("agent.settings.limit.title")}
          />
        </SettingBlock>

        <SettingBlock title={t("agent.settings.guard.title")} description={t("agent.settings.guard.desc")}>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-muted-foreground">{t(settings.guardShell ? "agent.settings.guard.on" : "agent.settings.guard.off")}</span>
            <Switch
              checked={settings.guardShell}
              onCheckedChange={(checked) => void deck.settings.update({ guardShell: checked })}
              aria-label={t("agent.settings.guard.title")}
            />
          </div>
        </SettingBlock>

        <div className="flex flex-col gap-2 py-3">
          <span className="text-[13px] font-medium text-foreground">{t("agent.settings.protected.title")}</span>
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">{t("agent.settings.protected.desc")}</p>
          <ProtectedContainersPicker deck={deck} containers={containers} selected={settings.protectedContainers} loading={dockerStatus === "loading"} />
        </div>

        {settings.oncallIgnored.length > 0 ? (
          <div className="flex flex-col gap-2 py-3">
            <span className="text-[13px] font-medium text-foreground">{t("agent.settings.ignored.title")}</span>
            <p className="text-[11.5px] leading-relaxed text-muted-foreground">{t("agent.settings.ignored.desc")}</p>
            <ul className="flex flex-col gap-1">
              {settings.oncallIgnored.map((name) => (
                <li key={name} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-[12px] text-foreground/85">{name}</span>
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => void deck.settings.update({ oncallIgnored: settings.oncallIgnored.filter((item) => item !== name) })}
                  >
                    {t("agent.settings.ignored.restore")}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </section>
  );
}
