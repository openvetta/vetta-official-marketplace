import { useTranslation } from "@vetta-org/plugin-sdk";
import { SegmentedControl } from "@vetta-org/theme-ui/plugin-ui";
import { type ReactElement, useState } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import { AUTONOMY_LEVELS, type AutonomyLevel } from "../../../domain/console-settings";
import { ConfirmDialog } from "../../../shared/components/confirm-dialog";
import { SectionHeading } from "../../../shared/components/section-heading";

export function PermissionLevelPanel({ deck, autonomy }: { deck: ConsoleDeck; autonomy: AutonomyLevel }): ReactElement {
  const { t } = useTranslation();
  const [confirmOpen, setConfirmOpen] = useState(false);

  const choose = (next: AutonomyLevel): void => {
    if (next === autonomy) return;
    if (next === "autopilot") {
      setConfirmOpen(true);
      return;
    }
    void deck.settings.update({ autonomy: next });
  };

  return (
    <section>
      <SectionHeading title={t("agent.access.title")} />
      <div className="flex flex-col gap-2 pt-3">
        <SegmentedControl<AutonomyLevel>
          items={AUTONOMY_LEVELS.map((level) => ({ key: level, label: t(`agent.access.${level}`) }))}
          value={autonomy}
          onChange={choose}
        />
        <p className="text-[12px] leading-relaxed text-muted-foreground">{t(`agent.access.${autonomy}.desc`)}</p>
      </div>
      <ConfirmDialog
        open={confirmOpen}
        title={t("agent.access.confirmTitle")}
        description={t("agent.access.confirmBody")}
        confirmLabel={t("agent.access.confirmAction")}
        destructive={false}
        onConfirm={() => void deck.settings.update({ autonomy: "autopilot" })}
        onClose={() => setConfirmOpen(false)}
      />
    </section>
  );
}
