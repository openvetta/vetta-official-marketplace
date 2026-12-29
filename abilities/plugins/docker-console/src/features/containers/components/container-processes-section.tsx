import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Spin } from "@vetta-org/ui";
import type { ReactElement } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { ContainerSummary, FilesystemChange } from "../../../domain/docker-types";
import { SectionHeading } from "../../../shared/components/section-heading";
import { useContainerChanges } from "../hooks/use-container-changes";
import { useContainerProcesses } from "../hooks/use-container-processes";

const CHANGE_LETTER: Record<FilesystemChange["kind"], string> = { added: "A", changed: "C", deleted: "D" };
const CHANGE_TONE: Record<FilesystemChange["kind"], string> = {
  added: "text-emerald-600 dark:text-emerald-400",
  changed: "text-amber-600 dark:text-amber-400",
  deleted: "text-red-600 dark:text-red-400"
};

export function ContainerProcessesSection({ deck, container }: { deck: ConsoleDeck; container: ContainerSummary }): ReactElement {
  const { t } = useTranslation();
  const active = container.state === "running" || container.state === "paused";
  const processes = useContainerProcesses(deck, container.id, active);
  const changes = useContainerChanges(deck, container.id);

  return (
    <div className="h-full overflow-y-auto px-5 py-4">
      <div className="flex flex-col gap-6">
        <section>
          <SectionHeading title={t("containers.processes.title")} count={processes.status === "ready" ? processes.rows.length : undefined}>
            {active ? (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t("containers.processes.refresh")}
                title={t("containers.processes.refresh")}
                disabled={processes.status === "loading"}
                onClick={processes.reload}
              >
                <span aria-hidden="true" className="icon-[solar--refresh-linear] size-3.5" />
              </Button>
            ) : null}
          </SectionHeading>
          {!active ? (
            <div className="mt-2">
              <p className="text-[12px] text-foreground/85">{t("containers.processes.stopped")}</p>
              <p className="mt-0.5 text-[11.5px] text-muted-foreground">{t("containers.processes.stoppedDetail")}</p>
            </div>
          ) : processes.status === "loading" && processes.rows.length === 0 ? (
            <div className="mt-2 flex items-center gap-2 text-[11.5px] text-muted-foreground">
              <Spin size="sm" className="text-muted-foreground" />
              {t("containers.processes.loading")}
            </div>
          ) : processes.status === "failed" ? (
            <div className="mt-2 flex flex-col items-start gap-2">
              <p className="text-[11.5px] text-red-600 dark:text-red-400">{t("containers.processes.failed")}</p>
              {processes.error ? <p className="break-all font-mono text-[11px] text-muted-foreground">{processes.error}</p> : null}
              <Button variant="secondary" size="sm" onClick={processes.reload}>{t("common.retry")}</Button>
            </div>
          ) : processes.rows.length === 0 ? (
            <p className="mt-2 text-[11.5px] text-muted-foreground">{t("containers.processes.empty")}</p>
          ) : (
            <div className="mt-2 overflow-x-auto">
              <div className="grid min-w-[520px] grid-cols-[64px_72px_76px_minmax(0,1fr)] gap-2 border-b border-foreground/[0.06] pb-1 text-[10.5px] text-muted-foreground">
                <span>{t("containers.processes.pid")}</span>
                <span>{t("containers.processes.user")}</span>
                <span>{t("containers.processes.time")}</span>
                <span>{t("containers.processes.command")}</span>
              </div>
              {processes.rows.map((row, index) => (
                <div key={`${row.pid}-${index}`} className="grid min-w-[520px] grid-cols-[64px_72px_76px_minmax(0,1fr)] gap-2 py-1 font-mono text-[11.5px] leading-relaxed text-foreground/85">
                  <span className="truncate tabular-nums text-muted-foreground">{row.pid}</span>
                  <span className="truncate text-muted-foreground">{row.user}</span>
                  <span className="truncate tabular-nums text-muted-foreground">{row.time}</span>
                  <span className="min-w-0 break-all">{row.command}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section>
          <SectionHeading title={t("containers.changes.title")} count={changes.status === "ready" ? changes.changes.length : undefined}>
            {changes.status !== "idle" ? (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t("containers.changes.reload")}
                title={t("containers.changes.reload")}
                disabled={changes.status === "loading"}
                onClick={changes.load}
              >
                <span aria-hidden="true" className="icon-[solar--refresh-linear] size-3.5" />
              </Button>
            ) : null}
          </SectionHeading>
          {changes.status === "idle" ? (
            <div className="mt-2 flex flex-col items-start gap-2">
              <p className="text-[11.5px] leading-relaxed text-muted-foreground">{t("containers.changes.hint")}</p>
              <Button variant="secondary" size="sm" onClick={changes.load}>
                <span aria-hidden="true" className="icon-[solar--document-text-linear] size-3.5" />
                {t("containers.changes.load")}
              </Button>
            </div>
          ) : changes.status === "loading" ? (
            <div className="mt-2 flex items-center gap-2 text-[11.5px] text-muted-foreground">
              <Spin size="sm" className="text-muted-foreground" />
              {t("containers.changes.loading")}
            </div>
          ) : changes.status === "failed" ? (
            <div className="mt-2 flex flex-col items-start gap-2">
              <p className="text-[11.5px] text-red-600 dark:text-red-400">{t("containers.changes.failed")}</p>
              {changes.error ? <p className="break-all font-mono text-[11px] text-muted-foreground">{changes.error}</p> : null}
              <Button variant="secondary" size="sm" onClick={changes.load}>{t("common.retry")}</Button>
            </div>
          ) : changes.changes.length === 0 ? (
            <p className="mt-2 text-[11.5px] text-muted-foreground">{t("containers.changes.empty")}</p>
          ) : (
            <div className="mt-2 flex flex-col gap-0.5">
              {changes.changes.map((change, index) => (
                <div key={`${change.kind}-${change.path}-${index}`} className="flex items-baseline gap-2 font-mono text-[11.5px] leading-relaxed">
                  <span className={`w-4 shrink-0 text-center font-semibold ${CHANGE_TONE[change.kind]}`} title={t(`containers.changes.${change.kind}`)} aria-label={t(`containers.changes.${change.kind}`)}>
                    {CHANGE_LETTER[change.kind]}
                  </span>
                  <span className="min-w-0 flex-1 break-all text-foreground/85">{change.path}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
