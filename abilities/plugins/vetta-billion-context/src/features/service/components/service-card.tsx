import { useTranslation } from "@vetta-org/plugin-sdk";
import type { PluginServicePhase, PluginServiceStatus } from "@vetta-org/plugin-sdk";
import { type ReactElement } from "react";
import { Button } from "../../../shared/components/button";
import { Spin } from "../../../shared/components/spin";

const WORKING: ReadonlySet<PluginServicePhase> = new Set(["installing", "starting", "stopping"]);

function badgeClass(phase: PluginServicePhase): string {
  if (phase === "ready") return "bg-emerald-500/15 text-emerald-400";
  if (phase === "failed") return "bg-destructive/15 text-destructive";
  return "bg-primary/10 text-primary";
}

/** Service state and the controls that change it: install, start, stop, restart, open the dashboard. */
export function ServiceCard({ status, busy, onStart, onStop, onRestart, onOpenDashboard }: {
  status: PluginServiceStatus | undefined;
  busy: boolean;
  onStart: () => void;
  onStop: () => void;
  onRestart: () => void;
  onOpenDashboard: () => void;
}): ReactElement {
  const { t } = useTranslation();
  const phase = status?.phase ?? "stopped";
  const working = busy || WORKING.has(phase);
  const canStart = phase === "stopped" || phase === "failed" || phase === "disabled";
  return (
    <div className="rounded-xl border border-border/60 bg-gradient-to-br from-card/70 to-muted/20 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">{t("setup.title")}</p>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted-foreground">{t("setup.subtitle")}</p>
        </div>
        <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${badgeClass(phase)}`} role="status">
          {working ? <Spin /> : <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />}
          {t(`service.phase.${phase}`)}
        </span>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border/50 pt-3">
        {status ? <span className="rounded-md bg-background/50 px-2 py-1 text-[11px] tabular-nums text-muted-foreground">{t("service.version", { version: status.version })}</span> : null}
        <div className="ml-auto flex flex-wrap gap-2">
          {canStart ? (
            <Button className="border-primary/30 bg-primary/10 text-primary hover:bg-primary/15" onClick={onStart} disabled={working}>
              {t(status?.installed ? "service.start" : "service.install")}
            </Button>
          ) : null}
          {phase === "ready" ? (
            <>
              <Button className="border-primary/30 bg-primary/10 text-primary hover:bg-primary/15" onClick={onOpenDashboard}>{t("service.openDashboard")}</Button>
              <Button onClick={onRestart} disabled={working}>{t("service.restart")}</Button>
              <Button onClick={onStop} disabled={working}>{t("service.stop")}</Button>
            </>
          ) : null}
        </div>
      </div>
      {status?.message && phase === "failed" ? <p className="mt-3 text-xs text-destructive">{status.message}</p> : null}
    </div>
  );
}
