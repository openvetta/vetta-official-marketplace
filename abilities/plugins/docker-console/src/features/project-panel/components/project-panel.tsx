import { useActivityTab, useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Spin } from "@vetta-org/ui";
import { useCallback, useEffect, useMemo, type ReactElement } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { ContainerAction } from "../../../domain/docker-operations";
import type { ContainerSummary } from "../../../domain/docker-types";
import { EmptyState } from "../../../shared/components/empty-state";
import { EngineNotice } from "../../../shared/components/engine-notice";
import { SectionHeading } from "../../../shared/components/section-heading";
import { useObservable } from "../../../shared/state/observable";
import { useContainerOperations } from "../../containers/hooks/use-container-operations";
import { isRunning } from "../../containers/services/container-groups";
import { useProjectErrors } from "../hooks/use-project-errors";
import { matchProject } from "../services/project-match";
import { ProjectContainerRow } from "./project-container-row";
import { ProjectErrorList } from "./project-error-list";

/** Activity panel tab: the Compose project that owns the current folder, at a glance. */
export function ProjectPanel({ deck }: { deck: ConsoleDeck }): ReactElement {
  const { t } = useTranslation();
  const { cwd, active } = useActivityTab();
  const snapshot = useObservable(deck.store.state);
  const settings = useObservable(deck.settings.state);
  const { pending, run } = useContainerOperations(deck);
  const project = useMemo(() => matchProject(cwd, snapshot.containers), [cwd, snapshot.containers]);
  const errors = useProjectErrors(deck, project?.containers ?? [], active);
  const protectedNames = useMemo(() => new Set(settings.protectedContainers), [settings.protectedContainers]);

  useEffect(() => {
    if (!active) return;
    return deck.store.watch();
  }, [deck, active]);

  const openContainer = useCallback((name: string): void => {
    deck.open({ tab: "containers", container: name, section: "logs" });
  }, [deck]);

  const act = useCallback((container: ContainerSummary, action: ContainerAction): void => {
    void run({ kind: "container", action, container: { id: container.id, name: container.name } }, {
      key: container.name,
      action,
      label: t(`containers.action.${action}`),
      target: container.name
    });
  }, [run, t]);

  if (snapshot.status === "unavailable") {
    return (
      <div className="h-full min-h-0">
        <EngineNotice deck={deck} failure={snapshot.failure} />
      </div>
    );
  }
  if (snapshot.status === "loading" && snapshot.containers.length === 0) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spin size="sm" label={t("projectPanel.loading")} className="text-muted-foreground" />
      </div>
    );
  }
  if (!project) {
    return <EmptyState icon="icon-[solar--folder-2-linear]" title={t("projectPanel.empty.title")} detail={t("projectPanel.empty.detail")} />;
  }

  const running = project.containers.filter(isRunning).length;
  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden">
      <div className="shrink-0 px-4 pb-2 pt-3">
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className="icon-[solar--layers-minimalistic-linear] size-3.5 shrink-0 text-muted-foreground/70" />
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground" title={project.name}>{project.name}</span>
          <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-muted-foreground">
            {t("projectPanel.runningCount", { running, total: project.containers.length })}
          </span>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t("projectPanel.openWorkspace")}
            title={t("projectPanel.openWorkspace")}
            onClick={() => deck.open({ tab: "containers" })}
          >
            <span aria-hidden="true" className="icon-[solar--square-top-up-linear] size-3.5" />
          </Button>
        </div>
        {project.workingDir ? (
          <p className="mt-0.5 truncate font-mono text-[10.5px] text-muted-foreground/70" title={project.workingDir}>{project.workingDir}</p>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        <div className="px-4">
          <SectionHeading title={t("projectPanel.containers")} count={project.containers.length} />
        </div>
        <div className="px-2 py-1">
          <div className="flex flex-col gap-0.5">
            {project.containers.map((container) => (
              <ProjectContainerRow
                key={container.id}
                container={container}
                pendingAction={pending[container.name]}
                isProtected={protectedNames.has(container.name)}
                onOpen={openContainer}
                onAction={act}
              />
            ))}
          </div>
        </div>
        <div className="px-4">
          <SectionHeading title={t("projectPanel.errors")} count={errors.lines.length} />
        </div>
        <ProjectErrorList status={errors.status} lines={errors.lines} onOpen={openContainer} />
      </div>
    </div>
  );
}
