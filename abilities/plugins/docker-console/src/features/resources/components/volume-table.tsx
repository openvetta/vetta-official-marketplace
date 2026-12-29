import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Spin } from "@vetta-org/ui";
import { useMemo, useState, type ReactElement } from "react";
import type { ContainerSummary, VolumeSummary } from "../../../domain/docker-types";
import { EmptyState } from "../../../shared/components/empty-state";
import { formatDiskBytes } from "../../../shared/formatters/quantities";
import { displayVolumeName, summarizeNames, volumeUsers } from "../services/resource-labels";
import { compareNumber, compareText, nextSort, textMatch, type SortState } from "../services/resource-sorting";
import { ResourceToolbar } from "./resource-toolbar";
import { SortHeader } from "./sort-header";

export function VolumeTable({ volumes, containers, pendingKey, onDelete }: {
  volumes: readonly VolumeSummary[];
  containers: readonly ContainerSummary[];
  pendingKey: string | null;
  onDelete: (volume: VolumeSummary) => void;
}): ReactElement {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [unusedOnly, setUnusedOnly] = useState(false);
  const [sort, setSort] = useState<SortState>({ key: "size", direction: "desc" });

  const rows = useMemo(() => {
    const filtered = volumes.filter((volume) => {
      const used = volume.links > 0 || volumeUsers(volume.name, containers).length > 0;
      if (unusedOnly && used) return false;
      return textMatch(query, volume.name, volume.composeProject, volume.driver, volume.anonymous ? t("resources.volume.anonymous") : t("resources.volume.named"));
    });
    return [...filtered].sort((left, right) => {
      switch (sort.key) {
        case "name": return compareText(left.name, right.name, sort.direction);
        case "owner": return compareText(left.composeProject ?? "", right.composeProject ?? "", sort.direction);
        case "links": return compareNumber(left.links, right.links, sort.direction);
        default: return compareNumber(left.sizeBytes, right.sizeBytes, sort.direction);
      }
    });
  }, [volumes, containers, query, unusedOnly, sort, t]);

  const clearFilters = (): void => { setQuery(""); setUnusedOnly(false); };
  const changeSort = (key: string): void => setSort((current) => nextSort(current, key, key === "name" || key === "owner" ? "asc" : "desc"));

  if (!volumes.length) {
    return <EmptyState icon="icon-[solar--database-linear]" title={t("resources.empty.volumes")} detail={t("resources.empty.volumesDetail")} />;
  }

  return (
    <div>
      <ResourceToolbar
        query={query}
        onQueryChange={setQuery}
        placeholder={t("resources.search.volumes")}
        unusedOnly={unusedOnly}
        onUnusedOnlyChange={setUnusedOnly}
        shown={rows.length}
        total={volumes.length}
      />
      {rows.length === 0 ? (
        <EmptyState icon="icon-[solar--magnifier-linear]" title={t("resources.empty.filtered")} detail={t("resources.empty.filteredDetail")}>
          <Button variant="secondary" size="sm" onClick={clearFilters}>{t("resources.empty.reset")}</Button>
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] border-collapse text-[12px]">
            <thead>
              <tr className="border-b border-foreground/[0.08]">
                <SortHeader label={t("resources.col.volume")} sortKey="name" sort={sort} onSort={changeSort} className="pr-3" />
                <SortHeader label={t("resources.col.owner")} sortKey="owner" sort={sort} onSort={changeSort} className="px-2.5" />
                <SortHeader label={t("resources.col.size")} sortKey="size" sort={sort} onSort={changeSort} align="right" className="px-2.5" />
                <SortHeader label={t("resources.col.usedBy")} sortKey="links" sort={sort} onSort={changeSort} align="right" className="px-2.5" />
                <th scope="col" className="py-1.5 pl-2.5 text-right text-[11px] font-medium text-muted-foreground">{t("resources.col.actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-foreground/[0.05]">
              {rows.map((volume) => {
                const users = volumeUsers(volume.name, containers);
                const inUse = volume.links > 0 || users.length > 0;
                const usedNames = users.length ? summarizeNames(users, 2) : t("resources.usedByCount", { count: Math.max(volume.links, 1) });
                const inUseReason = t("resources.action.inUseCannotDelete", { names: usedNames });
                const shortName = displayVolumeName(volume.name);
                const removeKey = `remove-volume:${volume.name}`;
                return (
                  <tr key={volume.name} className="group transition-colors hover:bg-foreground/[0.03]">
                    <td className="py-2 pr-3">
                      <div className="max-w-[13rem] truncate font-mono text-[11.5px] text-foreground/90" title={volume.name}>{shortName}</div>
                      <div className="text-[10.5px] text-muted-foreground/60">{volume.anonymous ? t("resources.volume.anonymous") : t("resources.volume.named")}</div>
                    </td>
                    <td className="px-2.5 py-2 text-muted-foreground">
                      <span className="block max-w-[10rem] truncate" title={volume.composeProject ?? undefined}>{volume.composeProject ?? "—"}</span>
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2 text-right font-mono tabular-nums text-foreground/85">{formatDiskBytes(volume.sizeBytes)}</td>
                    <td className="px-2.5 py-2 text-right">
                      {inUse ? (
                        <span className="ml-auto block max-w-[11rem] truncate text-muted-foreground" title={users.length ? users.join(", ") : usedNames}>{usedNames}</span>
                      ) : (
                        <span className="text-muted-foreground/70">{t("resources.state.unused")}</span>
                      )}
                    </td>
                    <td className="py-2 pl-2.5 text-right">
                      <span title={inUse ? inUseReason : undefined} className="inline-flex">
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={inUse ? inUseReason : t("resources.action.deleteVolume", { name: volume.name })}
                          title={inUse ? inUseReason : t("resources.action.deleteVolume", { name: volume.name })}
                          disabled={inUse || pendingKey !== null}
                          onClick={() => onDelete(volume)}
                          className={inUse ? "" : "hover:text-red-500 dark:hover:text-red-400"}
                        >
                          {pendingKey === removeKey ? (
                            <Spin size="sm" className="text-muted-foreground" />
                          ) : (
                            <span aria-hidden="true" className="icon-[solar--trash-bin-minimalistic-linear] size-3.5" />
                          )}
                        </Button>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
