import { useTranslation } from "@vetta-org/plugin-sdk";
import { SegmentedControl } from "@vetta-org/theme-ui/plugin-ui";
import { Button, Input, INPUT_FILL_CLASS, Spin } from "@vetta-org/ui";
import { useMemo, type ReactElement } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { ContainerSummary, StatsSample } from "../../../domain/docker-types";
import { EmptyState } from "../../../shared/components/empty-state";
import { useObservable } from "../../../shared/state/observable";
import { useContainerOperations } from "../hooks/use-container-operations";
import { filterContainers, groupContainers, isProblem, isRunning, matchesQuery, type ContainerFilter, type ContainerGroup } from "../services/container-groups";
import { ContainerGroupHeader, type ProjectAction } from "./container-group-header";
import { ContainerListRow } from "./container-list-row";

export function ContainerList({ deck, containers, stats, status, selectedName, query, onQueryChange, filter, onFilterChange, onSelect }: {
  deck: ConsoleDeck;
  containers: readonly ContainerSummary[];
  stats: ReadonlyMap<string, readonly StatsSample[]>;
  status: "loading" | "ready" | "unavailable";
  selectedName: string | null;
  query: string;
  onQueryChange: (query: string) => void;
  filter: ContainerFilter;
  onFilterChange: (filter: ContainerFilter) => void;
  onSelect: (name: string) => void;
}): ReactElement {
  const { t } = useTranslation();
  const settings = useObservable(deck.settings.state);
  const { pending, run } = useContainerOperations(deck);
  const groups = useMemo(() => groupContainers(filterContainers(containers, filter, query)), [containers, filter, query]);
  const searched = useMemo(() => containers.filter((container) => matchesQuery(container, query)), [containers, query]);
  const protectedNames = useMemo(() => new Set(settings.protectedContainers), [settings.protectedContainers]);
  const runningCount = searched.filter(isRunning).length;
  const problemCount = searched.filter(isProblem).length;

  const runProjectAction = (group: ContainerGroup, action: ProjectAction): void => {
    const compose = group.containers[0]?.compose;
    if (!compose || !group.projectName) return;
    const label = t(`containers.action.${action}`);
    void run({
      kind: "compose",
      action,
      project: {
        name: group.projectName,
        workingDir: compose.workingDir,
        configFiles: compose.configFiles,
        environmentFiles: compose.environmentFiles
      },
      services: []
    }, { key: `project:${group.projectName}`, action, label, target: group.projectName });
  };

  const clearFilters = (): void => {
    onQueryChange("");
    onFilterChange("all");
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-col gap-2 px-3 pb-2 pt-3">
        <div className="relative">
          <span aria-hidden="true" className="icon-[solar--magnifier-linear] pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground/60" />
          <Input
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder={t("containers.search.placeholder")}
            aria-label={t("containers.search.placeholder")}
            className={`${INPUT_FILL_CLASS} h-8 pl-8 pr-8`}
          />
          {query ? (
            <button
              type="button"
              aria-label={t("containers.search.clear")}
              title={t("containers.search.clear")}
              onClick={() => onQueryChange("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span aria-hidden="true" className="icon-[solar--close-circle-linear] block size-3.5" />
            </button>
          ) : null}
        </div>
        <SegmentedControl<ContainerFilter>
          items={[
            { key: "all", label: t("containers.filter.all"), count: searched.length },
            { key: "running", label: t("containers.filter.running"), count: runningCount },
            { key: "problem", label: t("containers.filter.problem"), count: problemCount }
          ]}
          value={filter}
          onChange={onFilterChange}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {status === "loading" && containers.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <Spin size="sm" label={t("containers.list.loading")} className="text-muted-foreground" />
          </div>
        ) : containers.length === 0 ? (
          <EmptyState icon="icon-[solar--box-minimalistic-linear]" title={t("containers.list.empty.title")} detail={t("containers.list.empty.detail")} />
        ) : groups.length === 0 ? (
          <EmptyState icon="icon-[solar--filter-linear]" title={t("containers.list.noMatch.title")} detail={t("containers.list.noMatch.detail")}>
            <Button variant="secondary" size="sm" onClick={clearFilters}>{t("containers.list.clearFilters")}</Button>
          </EmptyState>
        ) : (
          groups.map((group) => (
            <div key={group.projectName ?? "__standalone"}>
              <ContainerGroupHeader
                group={group}
                pendingAction={group.projectName ? pending[`project:${group.projectName}`] : undefined}
                onAction={(action) => runProjectAction(group, action)}
              />
              <div className="flex flex-col gap-0.5 pb-2">
                {group.containers.map((container) => (
                  <ContainerListRow
                    key={container.id}
                    container={container}
                    samples={stats.get(container.id) ?? []}
                    selected={selectedName === container.name}
                    isProtected={protectedNames.has(container.name)}
                    onSelect={onSelect}
                  />
                ))}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
