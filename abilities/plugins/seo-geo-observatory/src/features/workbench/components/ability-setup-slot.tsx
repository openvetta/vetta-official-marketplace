import { useTranslation, type PluginAbilityDetailSlotProps, type PluginContext } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import type { ObservatoryStore } from "../../../domain/observatory-store";
import { buildGuidedSetupPrompt, handoffPromptToAgent } from "../../../services/agent-handoff-service";
import { useObservatoryStore } from "../hooks/use-observatory-store";

export interface AbilitySetupSlotProps extends PluginAbilityDetailSlotProps {
  ctx: PluginContext;
  store: ObservatoryStore;
  viewId: string;
}

/**
 * Setup/status surface on the plugin detail page: one calm card with the plugin mark,
 * live tracked counts and the two ways in (open the workbench or let the Agent configure it).
 */
export function AbilitySetupSlot({ ctx, store, viewId, enabled }: AbilitySetupSlotProps) {
  const { t, locale } = useTranslation();
  const { state, activeSite } = useObservatoryStore(store);

  const alertCount = Object.values(state.snapshots).reduce((sum, snapshot) => sum + snapshot.alerts.length, 0);
  const latestAudit = activeSite ? state.auditRuns[activeSite.id]?.[0] : undefined;

  const handleGuidedSetup = () => {
    if (!enabled) return;
    const prompt = buildGuidedSetupPrompt({ locale, site: activeSite, focus: "all" });
    void handoffPromptToAgent(ctx, prompt, activeSite?.repoBinding?.rootPath);
  };

  return (
    <section className="overflow-hidden rounded-2xl bg-card text-foreground">
      <div className="flex flex-col gap-5 px-6 py-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-4">
          <div className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-muted">
            {ctx.plugin.iconUrl ? (
              <img src={ctx.plugin.iconUrl} alt="" className="size-8 object-contain" />
            ) : (
              <span className="icon-[solar--radar-2-linear] size-5 text-muted-foreground" aria-hidden />
            )}
          </div>
          <div className="min-w-0 space-y-1.5">
            <h3 className="text-[15px] font-semibold tracking-tight text-foreground">{t("abilityDetail.headline")}</h3>
            <p className="max-w-lg text-[12px] leading-relaxed text-muted-foreground">
              {t("abilityDetail.summary", { brands: state.brands.length, sites: state.sites.length })}
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-1.5 rounded-full bg-primary/70" aria-hidden />
                {t("abilityDetail.statsSites", { count: state.sites.length })}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-1.5 rounded-full bg-muted-foreground/50" aria-hidden />
                {t("abilityDetail.statsBrands", { count: state.brands.length })}
              </span>
              {alertCount > 0 ? (
                <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
                  <span className="size-1.5 rounded-full bg-amber-500" aria-hidden />
                  {t("abilityDetail.statsAlerts", { count: alertCount })}
                </span>
              ) : null}
              {latestAudit ? (
                <span className="tabular-nums">{t("abilityDetail.lastAudit", { score: latestAudit.seoScore })}</span>
              ) : null}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button type="button" variant="ghost" size="sm" disabled={!enabled} onClick={handleGuidedSetup}>
            <span className="icon-[solar--magic-stick-3-linear] size-3.5" aria-hidden />
            <span>{t("abilityDetail.guidedSetup")}</span>
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={!enabled}
            onClick={() => void ctx.ui.openWorkspaceView(viewId)}
          >
            <span>{t("abilityDetail.openWorkbench")}</span>
            <span className="icon-[solar--arrow-right-linear] size-3.5" aria-hidden />
          </Button>
        </div>
      </div>
      {!enabled ? (
        <div className="border-t border-border/50 px-6 py-2.5 text-[11px] text-muted-foreground">
          {t("abilityDetail.disabledHint")}
        </div>
      ) : null}
    </section>
  );
}
