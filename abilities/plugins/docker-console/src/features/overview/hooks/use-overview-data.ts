import { useMemo } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import { useObservable } from "../../../shared/state/observable";
import { buildAttentionItems } from "../services/attention-items";
import { countContainers } from "../services/overview-counts";
import { rankByCpu, rankByMemory } from "../services/resource-ranking";
import { aggregateSystemSeries, latestSamples, systemCapacity } from "../services/system-metrics";
import { useNow } from "./use-now";

export type OverviewData = ReturnType<typeof useOverviewData>;

export function useOverviewData(deck: ConsoleDeck) {
  const snapshot = useObservable(deck.store.state);
  const incidents = useObservable(deck.incidents.incidents);
  const records = useObservable(deck.gate.records);
  const now = useNow();

  const latest = useMemo(() => latestSamples(snapshot.stats), [snapshot.stats]);
  const series = useMemo(() => aggregateSystemSeries(snapshot.stats), [snapshot.stats]);
  const capacity = useMemo(() => systemCapacity(snapshot.engine), [snapshot.engine]);
  const attention = useMemo(() => buildAttentionItems(incidents, records, snapshot.containers), [incidents, records, snapshot.containers]);
  const cpuRanking = useMemo(() => rankByCpu(snapshot.containers, latest), [snapshot.containers, latest]);
  const memoryRanking = useMemo(() => rankByMemory(snapshot.containers, latest), [snapshot.containers, latest]);
  const counts = useMemo(() => countContainers(snapshot.containers, incidents), [snapshot.containers, incidents]);

  return { snapshot, series, latest, capacity, attention, cpuRanking, memoryRanking, events: snapshot.events, counts, now };
}
