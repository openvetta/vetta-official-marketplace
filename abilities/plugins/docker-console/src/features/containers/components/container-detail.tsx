import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Spin } from "@vetta-org/ui";
import { useState, type ReactElement } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { ContainerAction } from "../../../domain/docker-operations";
import { operationCommand, type DockerOperation } from "../../../domain/docker-operations";
import type { ContainerSummary, StatsSample } from "../../../domain/docker-types";
import { ConfirmDialog } from "../../../shared/components/confirm-dialog";
import { StatusDot } from "../../../shared/components/status-dot";
import { formatSpan } from "../../../shared/formatters/local-time";
import { TONE_TEXT } from "../../../shared/state/container-tone";
import { useObservable } from "../../../shared/state/observable";
import { useContainerOperations } from "../hooks/use-container-operations";
import { buildHandoffPrompt } from "../services/handoff-prompt";
import { containerStatus } from "../services/container-status";
import { ContainerConfigSection } from "./container-config-section";
import { ContainerLimitDialog, type LimitChange } from "./container-limit-dialog";
import { ContainerLogsSection } from "./container-logs-section";
import { ContainerProcessesSection } from "./container-processes-section";
import { ContainerUsageSection } from "./container-usage-section";

export type ContainerSection = "logs" | "usage" | "config" | "processes";

const SECTIONS: Array<{ key: ContainerSection; icon: string }> = [
  { key: "logs", icon: "icon-[solar--document-text-linear]" },
  { key: "usage", icon: "icon-[solar--pulse-2-linear]" },
  { key: "config", icon: "icon-[solar--settings-linear]" },
  { key: "processes", icon: "icon-[solar--cpu-linear]" }
];

export function ContainerDetail({ deck, container, samples, section, onSectionChange }: {
  deck: ConsoleDeck;
  container: ContainerSummary;
  samples: readonly StatsSample[];
  section: ContainerSection;
  onSectionChange: (section: ContainerSection) => void;
}): ReactElement {
  const { t, locale } = useTranslation();
  const settings = useObservable(deck.settings.state);
  const isProtected = settings.protectedContainers.includes(container.name);
  const { pending, run } = useContainerOperations(deck);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteForce, setDeleteForce] = useState(false);
  const [deleteVolumes, setDeleteVolumes] = useState(false);
  const [limitsOpen, setLimitsOpen] = useState(false);

  const status = containerStatus(container);
  const statusLabel = t(status.key, status.params);
  const busy = Boolean(pending[container.name]);
  const pendingAction = pending[container.name];
  const running = container.state === "running" || container.state === "paused" || container.state === "restarting";
  const startedAt = container.startedAt ? Date.parse(container.startedAt) : Number.NaN;
  const uptime = running && Number.isFinite(startedAt) ? formatSpan(Date.now() - startedAt) : null;

  const ref = { id: container.id, name: container.name };

  const act = (action: ContainerAction, label: string): void => {
    void run({ kind: "container", action, container: ref }, { key: container.name, action, label, target: container.name });
  };

  const transportButton = (action: ContainerAction, label: string, icon: string): ReactElement => {
    const active = pendingAction === action;
    return (
      <Button
        key={action}
        variant="ghost"
        size="sm"
        disabled={busy}
        aria-label={label}
        title={label}
        onClick={() => act(action, label)}
      >
        {active
          ? <Spin size="sm" className="size-3.5" />
          : <span aria-hidden="true" className={`${icon} size-3.5`} />}
        {label}
      </Button>
    );
  };

  const transport: ReactElement[] = [];
  if (container.state === "exited" || container.state === "created" || container.state === "dead") {
    transport.push(transportButton("start", t("containers.action.start"), "icon-[solar--play-bold]"));
  }
  if (container.state === "running") {
    transport.push(transportButton("pause", t("containers.action.pause"), "icon-[solar--pause-bold]"));
  }
  if (container.state === "paused") {
    transport.push(transportButton("unpause", t("containers.action.unpause"), "icon-[solar--play-bold]"));
  }
  if (container.state !== "removing" && container.state !== "dead") {
    transport.push(transportButton("restart", t("containers.action.restart"), "icon-[solar--restart-bold]"));
  }
  if (running) {
    transport.push(transportButton("stop", t("containers.action.stop"), "icon-[solar--stop-bold]"));
  }

  const openDelete = (): void => {
    setDeleteForce(container.state === "running" || container.state === "paused" || container.state === "restarting");
    setDeleteVolumes(false);
    setDeleteOpen(true);
  };

  const deleteOperation: DockerOperation = {
    kind: "remove-container",
    container: ref,
    force: deleteForce,
    anonymousVolumes: deleteVolumes
  };

  const confirmDelete = async (): Promise<void> => {
    const done = await run(deleteOperation, {
      key: container.name,
      action: "remove",
      label: t("containers.action.delete"),
      target: container.name
    });
    if (done) deck.open({ tab: "containers" });
  };

  const submitLimits = (change: LimitChange): Promise<boolean> => {
    const operation: DockerOperation = { kind: "update-container", container: ref, ...change };
    return run(operation, { key: container.name, action: "update", label: t("containers.action.limits"), target: container.name });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 px-5 pb-2 pt-4">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-2">
              <StatusDot tone={status.tone} label={statusLabel} />
              <h1 className="truncate text-[15px] font-semibold tracking-tight text-foreground">{container.name}</h1>
              <span className={`shrink-0 text-[11.5px] font-medium ${TONE_TEXT[status.tone]}`}>{statusLabel}</span>
              {isProtected ? (
                <span className="flex shrink-0 items-center gap-1 rounded bg-foreground/[0.06] px-1.5 py-0.5 text-[10px] text-muted-foreground">
                  <span aria-hidden="true" className="icon-[solar--shield-check-linear] size-3" />
                  {t("containers.protected.badge")}
                </span>
              ) : null}
            </div>
            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-muted-foreground">
              <span className="truncate font-mono">{container.image}</span>
              {uptime ? <><span aria-hidden="true">·</span><span className="font-mono tabular-nums">{t("containers.detail.up", { span: uptime })}</span></> : null}
              {container.restartCount > 0 ? <><span aria-hidden="true">·</span><span>{t("containers.detail.restarts", { count: container.restartCount })}</span></> : null}
              <span aria-hidden="true">·</span>
              <span className="truncate">{container.compose ? `${container.compose.project} / ${container.compose.service}` : t("containers.detail.standalone")}</span>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-0.5">
            {transport}
            {running ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    disabled={busy}
                    aria-label={t("containers.action.more")}
                    title={t("containers.action.more")}
                  >
                    {pendingAction === "kill"
                      ? <Spin size="sm" className="size-4" />
                      : <span aria-hidden="true" className="icon-[solar--menu-dots-linear] size-4" />}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => act("kill", t("containers.action.kill"))} disabled={busy}>
                    {t("containers.action.kill")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => { void deck.handToAgent(buildHandoffPrompt(container, locale), container.compose?.workingDir ?? null); }}
          >
            <span aria-hidden="true" className="icon-[solar--bot-linear] size-3.5" />
            {t("containers.action.handoff")}
          </Button>
          <Button
            variant={isProtected ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={isProtected}
            title={t("containers.action.protectedHint")}
            onClick={() => { void deck.settings.toggleProtected(container.name); }}
          >
            <span aria-hidden="true" className={`${isProtected ? "icon-[solar--shield-check-linear]" : "icon-[solar--shield-linear]"} size-3.5`} />
            {t("containers.action.protected")}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setLimitsOpen(true)}>
            <span aria-hidden="true" className="icon-[solar--tuning-2-linear] size-3.5" />
            {t("containers.action.limits")}
          </Button>
          <div className="ml-auto">
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              className="text-red-600 hover:bg-red-500/10 hover:text-red-600 dark:text-red-400 dark:hover:text-red-400"
              onClick={openDelete}
            >
              {pendingAction === "remove"
                ? <Spin size="sm" className="size-3.5" />
                : <span aria-hidden="true" className="icon-[solar--trash-bin-minimalistic-linear] size-3.5" />}
              {t("containers.action.delete")}
            </Button>
          </div>
        </div>
      </header>

      <div role="tablist" aria-label={t("containers.section.tabs")} className="flex shrink-0 items-center gap-1 border-b border-foreground/[0.08] px-4">
        {SECTIONS.map((item) => {
          const active = section === item.key;
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onSectionChange(item.key)}
              className={`relative flex h-9 items-center gap-1.5 rounded-t px-2.5 text-[12px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${active ? "text-foreground" : "text-muted-foreground hover:text-foreground"}`}
            >
              <span aria-hidden="true" className={`${item.icon} size-3.5`} />
              {t(`containers.section.${item.key}`)}
              {active ? <span aria-hidden="true" className="absolute inset-x-2 -bottom-px h-px bg-foreground" /> : null}
            </button>
          );
        })}
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        {section === "logs" ? <ContainerLogsSection key={container.id} deck={deck} container={container} /> : null}
        {section === "usage" ? <ContainerUsageSection container={container} samples={samples} /> : null}
        {section === "config" ? <ContainerConfigSection key={container.id} deck={deck} container={container} /> : null}
        {section === "processes" ? <ContainerProcessesSection key={container.id} deck={deck} container={container} /> : null}
      </div>

      <ConfirmDialog
        open={deleteOpen}
        title={t("containers.delete.title", { name: container.name })}
        description={t("containers.delete.description")}
        command={operationCommand(deleteOperation)}
        confirmLabel={t("containers.delete.confirm")}
        onConfirm={() => { void confirmDelete(); }}
        onClose={() => setDeleteOpen(false)}
      >
        <label className="flex items-start gap-2 text-[12px] text-foreground/90">
          <input type="checkbox" className="mt-0.5 accent-primary" checked={deleteForce} onChange={(event) => setDeleteForce(event.target.checked)} />
          <span>{t("containers.delete.force")}</span>
        </label>
        <label className="flex items-start gap-2 text-[12px] text-foreground/90">
          <input type="checkbox" className="mt-0.5 accent-primary" checked={deleteVolumes} onChange={(event) => setDeleteVolumes(event.target.checked)} />
          <span>{t("containers.delete.volumes")}</span>
        </label>
      </ConfirmDialog>

      <ContainerLimitDialog
        open={limitsOpen}
        container={container}
        onClose={() => setLimitsOpen(false)}
        onSubmit={submitLimits}
      />
    </div>
  );
}
