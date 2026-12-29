import { type ReactElement, useCallback, useMemo } from "react";
import type { ConsoleDeck, WorkspaceParams } from "../../../console-deck";
import { useOverviewData } from "../hooks/use-overview-data";
import type { AttentionItem } from "../services/attention-items";
import { AttentionList } from "./attention-list";
import { EventFeed } from "./event-feed";
import { OverviewSkeleton } from "./overview-skeleton";
import { ResourceRankings } from "./resource-rankings";
import { SystemHero } from "./system-hero";

export function OverviewPage({ deck }: { deck: ConsoleDeck; params: WorkspaceParams }): ReactElement {
  const data = useOverviewData(deck);
  const containerNames = useMemo(() => new Map(data.snapshot.containers.map((container) => [container.id, container.name] as const)), [data.snapshot.containers]);
  const resolveContainer = useCallback((id: string): string | undefined => containerNames.get(id), [containerNames]);

  if (data.snapshot.status === "loading") return <OverviewSkeleton />;

  const openAttention = (item: AttentionItem): void => {
    if (item.kind === "incident") deck.open({ tab: "agent", incident: item.id });
    else if (item.kind === "operation") deck.open({ tab: "agent", operation: item.id });
    else deck.open({ tab: "containers", container: item.containerName });
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-8 px-6 py-5 pb-10">
        <SystemHero engine={data.snapshot.engine} series={data.series} capacity={data.capacity} counts={data.counts} />
        <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-8">
            <AttentionList items={data.attention} now={data.now} onOpen={openAttention} />
            <EventFeed
              events={data.events}
              now={data.now}
              resolveContainer={resolveContainer}
              onOpenContainer={(name) => deck.open({ tab: "containers", container: name })}
            />
          </div>
          <div className="min-w-0">
            <ResourceRankings
              cpu={data.cpuRanking}
              memory={data.memoryRanking}
              onOpen={(container) => deck.open({ tab: "containers", container: container.name })}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
