import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Spin } from "@vetta-org/ui";
import type { ReactElement } from "react";
import { groupSummary, type ContainerGroup } from "../services/container-groups";

export type ProjectAction = "start" | "stop" | "restart";

export function ContainerGroupHeader({ group, pendingAction, onAction }: {
  group: ContainerGroup;
  pendingAction: string | undefined;
  onAction: (action: ProjectAction) => void;
}): ReactElement {
  const { t } = useTranslation();
  const summary = groupSummary(group);
  const compose = group.containers[0]?.compose ?? null;
  const name = group.projectName;
  const busy = Boolean(pendingAction);

  const button = (action: ProjectAction, icon: string, disabled: boolean): ReactElement => (
    <Button
      key={action}
      variant="ghost"
      size="icon-xs"
      aria-label={t(`containers.group.${action}`, { name: name ?? "" })}
      title={t(`containers.group.${action}`, { name: name ?? "" })}
      disabled={busy || disabled}
      onClick={() => onAction(action)}
    >
      {pendingAction === action
        ? <Spin size="sm" className="size-3" />
        : <span aria-hidden="true" className={`${icon} size-3.5`} />}
    </Button>
  );

  return (
    <div className="sticky top-0 z-10 flex h-8 items-center gap-1.5 bg-background pr-1" title={group.workingDir ?? undefined}>
      <span aria-hidden="true" className={`${name ? "icon-[solar--layers-minimalistic-linear]" : "icon-[solar--box-linear]"} size-3.5 shrink-0 text-muted-foreground/70`} />
      <span className="min-w-0 truncate text-[11px] font-medium tracking-wide text-muted-foreground">
        {name ?? t("containers.group.standalone")}
      </span>
      <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-muted-foreground/60">
        {summary.running}/{summary.total}
      </span>
      {name && compose ? (
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {button("start", "icon-[solar--play-bold]", !summary.canStart)}
          {button("stop", "icon-[solar--stop-bold]", !summary.canStop)}
          {button("restart", "icon-[solar--restart-bold]", false)}
        </div>
      ) : null}
    </div>
  );
}
