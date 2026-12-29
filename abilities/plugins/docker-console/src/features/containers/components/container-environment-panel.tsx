import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Spin } from "@vetta-org/ui";
import { useEffect, useState, type ReactElement } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { ContainerSummary } from "../../../domain/docker-types";
import { SectionHeading } from "../../../shared/components/section-heading";
import { useContainerEnvironment } from "../hooks/use-container-environment";

/** Environment variables, read only when the user asks; sensitive values stay masked until clicked. */
export function ContainerEnvironmentPanel({ deck, container }: { deck: ConsoleDeck; container: ContainerSummary }): ReactElement {
  const { t } = useTranslation();
  const environment = useContainerEnvironment(deck, container.id);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());

  useEffect(() => { setRevealed(new Set()); }, [container.id]);

  const toggle = (name: string): void => {
    setRevealed((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  return (
    <section>
      <SectionHeading title={t("containers.config.environment")} count={environment.status === "ready" ? environment.variables.length : undefined}>
        {environment.status === "idle" ? (
          <Button variant="ghost" size="xs" onClick={environment.load}>
            <span aria-hidden="true" className="icon-[solar--key-linear] size-3.5" />
            {t("containers.config.environmentRead")}
          </Button>
        ) : null}
        {environment.status === "loading" ? <Spin size="sm" label={t("containers.config.environmentLoading")} className="mr-1 text-muted-foreground" /> : null}
        {environment.status === "ready" || environment.status === "failed" ? (
          <Button variant="ghost" size="icon-xs" aria-label={t("containers.config.environmentReload")} title={t("containers.config.environmentReload")} onClick={environment.load}>
            <span aria-hidden="true" className="icon-[solar--refresh-linear] size-3.5" />
          </Button>
        ) : null}
      </SectionHeading>
      {environment.status === "idle" ? (
        <p className="mt-2 text-[11.5px] leading-relaxed text-muted-foreground">{t("containers.config.environmentHint")}</p>
      ) : null}
      {environment.status === "loading" ? (
        <p className="mt-2 text-[11.5px] text-muted-foreground">{t("containers.config.environmentLoading")}</p>
      ) : null}
      {environment.status === "failed" ? (
        <div className="mt-2 flex flex-col items-start gap-2">
          <p className="text-[11.5px] text-red-600 dark:text-red-400">{t("containers.config.environmentFailed")}</p>
          {environment.error ? <p className="break-all font-mono text-[11px] text-muted-foreground">{environment.error}</p> : null}
          <Button variant="secondary" size="sm" onClick={environment.load}>{t("common.retry")}</Button>
        </div>
      ) : null}
      {environment.status === "ready" && environment.variables.length === 0 ? (
        <p className="mt-2 text-[11.5px] text-muted-foreground">{t("containers.config.environmentEmpty")}</p>
      ) : null}
      {environment.status === "ready" && environment.variables.length > 0 ? (
        <div className="mt-2 flex flex-col gap-1">
          {environment.variables.map((variable) => {
            const hidden = variable.sensitive && !revealed.has(variable.name);
            return (
              <div key={variable.name} className="flex items-start gap-1.5 rounded px-1 py-0.5 font-mono text-[11.5px] leading-relaxed hover:bg-foreground/[0.03]">
                <span className="shrink-0 text-muted-foreground">{variable.name}</span>
                <span className="shrink-0 text-muted-foreground/40">=</span>
                <span className={`min-w-0 flex-1 break-all ${hidden ? "select-none text-muted-foreground/70" : "text-foreground/90"}`}>
                  {hidden ? "••••••" : variable.value || <span className="text-muted-foreground/50">{t("containers.config.environmentEmptyValue")}</span>}
                </span>
                {variable.sensitive ? (
                  <button
                    type="button"
                    aria-label={hidden ? t("containers.config.reveal", { name: variable.name }) : t("containers.config.hide", { name: variable.name })}
                    title={hidden ? t("containers.config.reveal", { name: variable.name }) : t("containers.config.hide", { name: variable.name })}
                    aria-pressed={!hidden}
                    onClick={() => toggle(variable.name)}
                    className="shrink-0 rounded p-0.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span aria-hidden="true" className={`block size-3.5 ${hidden ? "icon-[solar--eye-linear]" : "icon-[solar--eye-closed-linear]"}`} />
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
