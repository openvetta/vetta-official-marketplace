import { useTranslation } from "@vetta-org/plugin-sdk";
import type { PluginServiceStatus } from "@vetta-org/plugin-sdk";
import { type ReactElement } from "react";
import { Button } from "../../../shared/components/button";
import { StatusDot } from "../../../shared/components/status-dot";
import { countKey } from "../../../shared/formatters/count-key";
import { canStartFrom, isInTransition, phaseTone } from "../service-phase";

/**
 * The service's state and the controls that change it. While it is down,
 * switched-on providers are not compressed, so that is said here in words.
 */
export function ServiceSection({ status, busy, error, switchedOn, onStart, onStop, onRestart }: {
  status: PluginServiceStatus | undefined;
  busy: boolean;
  error: string | undefined;
  /** How many providers have their switch on. */
  switchedOn: number;
  onStart: () => void;
  onStop: () => void;
  onRestart: () => void;
}): ReactElement {
  const { t } = useTranslation();
  const phase = status?.phase;
  const working = busy || (phase !== undefined && isInTransition(phase));
  const stopped = phase !== undefined && canStartFrom(phase);
  return (
    <section className="space-y-3" aria-label={t("service.title")}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-foreground">{t("service.title")}</h2>
          {status && phase ? (
            <p className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground" role="status">
                <StatusDot tone={phaseTone(phase)} working={working} />
                {t(`service.phase.${phase}`)}
              </span>
              {status.installed ? (
                <span className="tabular-nums">{t("service.version", { version: status.version.replace(/\+.*$/u, "") })}</span>
              ) : null}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {stopped ? (
            <Button tone="primary" onClick={onStart} disabled={working}>{t(status?.installed ? "service.start" : "service.install")}</Button>
          ) : null}
          {phase === "ready" ? (
            <>
              <Button onClick={onRestart} disabled={working}>{t("service.restart")}</Button>
              <Button onClick={onStop} disabled={working}>{t("service.stop")}</Button>
            </>
          ) : null}
        </div>
      </div>
      <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">{t("service.subtitle")}</p>
      {stopped && switchedOn > 0 ? (
        <p className="flex items-start gap-2 rounded-md bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-foreground" role="status">
          <span className="mt-0.5"><StatusDot tone="warning" /></span>
          {t(countKey("service.directNotice", switchedOn), { count: switchedOn })}
        </p>
      ) : null}
      {phase === "failed" && status?.message ? <p className="text-xs leading-relaxed text-destructive">{status.message}</p> : null}
      {error ? <p className="text-xs leading-relaxed text-destructive" role="alert">{t("service.actionFailed", { details: error })}</p> : null}
      {status?.recentOutput ? (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer select-none">{t("service.diagnostics")}</summary>
          <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-muted/50 p-3 font-mono text-[11px]">{status.recentOutput}</pre>
        </details>
      ) : null}
    </section>
  );
}
