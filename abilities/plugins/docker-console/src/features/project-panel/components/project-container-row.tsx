import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Spin } from "@vetta-org/ui";
import { memo, type ReactElement } from "react";
import type { ContainerAction } from "../../../domain/docker-operations";
import type { ContainerSummary } from "../../../domain/docker-types";
import { StatusDot } from "../../../shared/components/status-dot";
import { formatSpan } from "../../../shared/formatters/local-time";
import { TONE_TEXT } from "../../../shared/state/container-tone";
import { containerStatus } from "../../containers/services/container-status";

export const ProjectContainerRow = memo(function ProjectContainerRow({ container, pendingAction, isProtected, onOpen, onAction }: {
  container: ContainerSummary;
  pendingAction: string | undefined;
  isProtected: boolean;
  onOpen: (name: string) => void;
  onAction: (container: ContainerSummary, action: ContainerAction) => void;
}): ReactElement {
  const { t } = useTranslation();
  const status = containerStatus(container);
  const statusLabel = t(status.key, status.params);
  const busy = Boolean(pendingAction);
  const running = container.state === "running" || container.state === "paused" || container.state === "restarting";
  const startedAt = container.startedAt ? Date.parse(container.startedAt) : Number.NaN;
  const uptime = running && Number.isFinite(startedAt) ? formatSpan(Date.now() - startedAt) : null;
  const published = container.ports.filter((port) => port.hostPort !== null);

  const actionButton = (action: ContainerAction, icon: string): ReactElement => {
    const label = t(`projectPanel.action.${action}`, { name: container.name });
    return (
      <Button
        key={action}
        variant="ghost"
        size="icon-xs"
        aria-label={label}
        title={label}
        disabled={busy}
        onClick={() => onAction(container, action)}
      >
        {pendingAction === action
          ? <Spin size="sm" className="size-3" />
          : <span aria-hidden="true" className={`${icon} size-3.5`} />}
      </Button>
    );
  };

  const actions: ReactElement[] = [];
  if (container.state === "exited" || container.state === "created" || container.state === "dead") {
    actions.push(actionButton("start", "icon-[solar--play-bold]"));
  }
  if (container.state === "paused") {
    actions.push(actionButton("unpause", "icon-[solar--play-bold]"));
    actions.push(actionButton("stop", "icon-[solar--stop-bold]"));
  }
  if (container.state === "running" || container.state === "restarting") {
    actions.push(actionButton("restart", "icon-[solar--restart-bold]"));
    actions.push(actionButton("stop", "icon-[solar--stop-bold]"));
  }

  return (
    <div className="flex items-center gap-0.5 rounded-lg pr-1 transition-colors hover:bg-accent/40">
      <button
        type="button"
        onClick={() => onOpen(container.name)}
        className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <StatusDot tone={status.tone} label={statusLabel} />
          <span className="min-w-0 truncate text-[12px] font-medium text-foreground/90" title={container.name}>{container.name}</span>
          {isProtected ? (
            <span aria-label={t("containers.protected.badge")} title={t("containers.protected.badge")} className="icon-[solar--shield-check-linear] size-3 shrink-0 text-muted-foreground/70" />
          ) : null}
        </span>
        <span className="flex min-w-0 items-center gap-1.5 pl-3 text-[10.5px]">
          <span className={`shrink-0 font-medium ${TONE_TEXT[status.tone]}`}>{statusLabel}</span>
          {uptime ? <span className="shrink-0 font-mono tabular-nums text-muted-foreground/80">{uptime}</span> : null}
          {published.slice(0, 2).map((port) => (
            <span key={`${port.hostPort}-${port.containerPort}`} className="shrink-0 rounded bg-foreground/[0.06] px-1 font-mono text-[10px] text-muted-foreground" title={`${port.hostIp ?? ""}:${port.hostPort} → ${port.containerPort}/${port.protocol}`}>
              :{port.hostPort}
            </span>
          ))}
          {published.length > 2 ? <span className="shrink-0 font-mono text-[10px] text-muted-foreground/70">+{published.length - 2}</span> : null}
        </span>
      </button>
      {actions.length ? <div className="flex shrink-0 items-center gap-0.5">{actions}</div> : null}
    </div>
  );
});
