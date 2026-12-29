import { useState, type ReactElement } from "react";
import type { ConsoleDeck, WorkspaceParams } from "../../../console-deck";
import { findContainer } from "../../../domain/docker-store";
import { EngineNotice } from "../../../shared/components/engine-notice";
import { useObservable } from "../../../shared/state/observable";
import type { ContainerFilter } from "../services/container-groups";
import { ContainerDetail, type ContainerSection } from "./container-detail";
import { ContainerDetailEmpty } from "./container-detail-empty";
import { ContainerList } from "./container-list";

const SECTIONS: ContainerSection[] = ["logs", "usage", "config", "processes"];

export function ContainersPage({ deck, params }: { deck: ConsoleDeck; params: WorkspaceParams }): ReactElement {
  const snapshot = useObservable(deck.store.state);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ContainerFilter>("all");
  const section: ContainerSection = SECTIONS.includes(params.section as ContainerSection) ? (params.section as ContainerSection) : "logs";
  const selected = params.container ? findContainer(snapshot.containers, params.container) : null;

  if (snapshot.status === "unavailable") return <EngineNotice deck={deck} failure={snapshot.failure} />;

  const select = (name: string): void => {
    deck.open({ tab: "containers", container: name, section });
  };

  const changeSection = (next: ContainerSection): void => {
    if (!selected) return;
    deck.open({ tab: "containers", container: selected.name, section: next });
  };

  return (
    <div className="flex h-full min-h-0 text-foreground">
      <aside className="flex w-[310px] shrink-0 flex-col border-r border-foreground/[0.08]">
        <ContainerList
          deck={deck}
          containers={snapshot.containers}
          stats={snapshot.stats}
          status={snapshot.status}
          selectedName={selected?.name ?? null}
          query={query}
          onQueryChange={setQuery}
          filter={filter}
          onFilterChange={setFilter}
          onSelect={select}
        />
      </aside>
      <section className="min-w-0 flex-1 overflow-hidden">
        {selected ? (
          <ContainerDetail
            key={selected.id}
            deck={deck}
            container={selected}
            samples={snapshot.stats.get(selected.id) ?? []}
            section={section}
            onSectionChange={changeSection}
          />
        ) : (
          <ContainerDetailEmpty loading={snapshot.status === "loading"} requested={Boolean(params.container)} />
        )}
      </section>
    </div>
  );
}
