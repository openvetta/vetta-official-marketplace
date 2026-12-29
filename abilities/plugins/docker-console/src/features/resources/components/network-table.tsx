import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Spin } from "@vetta-org/ui";
import { useMemo, useState, type ReactElement } from "react";
import type { ContainerSummary, NetworkSummary } from "../../../domain/docker-types";
import { EmptyState } from "../../../shared/components/empty-state";
import { networkMembers, summarizeNames } from "../services/resource-labels";
import { compareNumber, compareText, nextSort, textMatch, type SortState } from "../services/resource-sorting";
import { ResourceToolbar } from "./resource-toolbar";
import { SortHeader } from "./sort-header";

export function NetworkTable({ networks, containers, pendingKey, onDelete }: {
  networks: readonly NetworkSummary[];
  containers: readonly ContainerSummary[];
  pendingKey: string | null;
  onDelete: (network: NetworkSummary) => void;
}): ReactElement {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [unusedOnly, setUnusedOnly] = useState(false);
  const [sort, setSort] = useState<SortState>({ key: "name", direction: "asc" });

  const rows = useMemo(() => {
    const filtered = networks.filter((network) => {
      if (unusedOnly && (network.builtin || network.containerIds.length > 0)) return false;
      return textMatch(query, network.name, network.driver, network.composeProject, ...network.subnets);
    });
    return [...filtered].sort((left, right) => {
      switch (sort.key) {
        case "driver": return compareText(left.driver, right.driver, sort.direction);
        case "subnets": return compareText(left.subnets.join(", "), right.subnets.join(", "), sort.direction);
        case "members": return compareNumber(left.containerIds.length, right.containerIds.length, sort.direction);
        default: return compareText(left.name, right.name, sort.direction);
      }
    });
  }, [networks, query, unusedOnly, sort]);

  const clearFilters = (): void => { setQuery(""); setUnusedOnly(false); };
  const changeSort = (key: string): void => setSort((current) => nextSort(current, key, key === "members" ? "desc" : "asc"));

  if (!networks.length) {
    return <EmptyState icon="icon-[solar--share-circle-linear]" title={t("resources.empty.networks")} detail={t("resources.empty.networksDetail")} />;
  }

  return (
    <div>
      <ResourceToolbar
        query={query}
        onQueryChange={setQuery}
        placeholder={t("resources.search.networks")}
        unusedOnly={unusedOnly}
        onUnusedOnlyChange={setUnusedOnly}
        shown={rows.length}
        total={networks.length}
      />
      {rows.length === 0 ? (
        <EmptyState icon="icon-[solar--magnifier-linear]" title={t("resources.empty.filtered")} detail={t("resources.empty.filteredDetail")}>
          <Button variant="secondary" size="sm" onClick={clearFilters}>{t("resources.empty.reset")}</Button>
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] border-collapse text-[12px]">
            <thead>
              <tr className="border-b border-foreground/[0.08]">
                <SortHeader label={t("resources.col.name")} sortKey="name" sort={sort} onSort={changeSort} className="pr-3" />
                <SortHeader label={t("resources.col.driver")} sortKey="driver" sort={sort} onSort={changeSort} className="px-2.5" />
                <SortHeader label={t("resources.col.subnets")} sortKey="subnets" sort={sort} onSort={changeSort} className="px-2.5" />
                <SortHeader label={t("resources.col.members")} sortKey="members" sort={sort} onSort={changeSort} align="right" className="px-2.5" />
                <th scope="col" className="py-1.5 pl-2.5 text-right text-[11px] font-medium text-muted-foreground">{t("resources.col.actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-foreground/[0.05]">
              {rows.map((network) => {
                const members = networkMembers(network.containerIds, containers);
                const usedNames = members.length ? summarizeNames(members, 2) : t("resources.usedByCount", { count: Math.max(network.containerIds.length, 1) });
                const blocked = network.builtin || network.containerIds.length > 0;
                const reason = network.builtin ? t("resources.action.builtinCannotDelete") : t("resources.action.inUseCannotDelete", { names: usedNames });
                const removeKey = `remove-network:${network.name}`;
                return (
                  <tr key={network.id} className="group transition-colors hover:bg-foreground/[0.03]">
                    <td className="py-2 pr-3">
                      <div className="max-w-[12rem] truncate text-foreground/90" title={network.name}>{network.name}</div>
                      {network.builtin ? <div className="text-[10.5px] text-muted-foreground/60">{t("resources.state.builtin")}</div> : null}
                    </td>
                    <td className="px-2.5 py-2 text-muted-foreground">{network.driver || "—"}</td>
                    <td className="px-2.5 py-2 font-mono text-[11px] text-muted-foreground">
                      <span className="block max-w-[10rem] truncate" title={network.subnets.join(", ") || undefined}>{network.subnets.length ? network.subnets.join(", ") : "—"}</span>
                    </td>
                    <td className="px-2.5 py-2 text-right">
                      {members.length || network.containerIds.length ? (
                        <span className="ml-auto block max-w-[11rem] truncate text-muted-foreground" title={members.join(", ") || undefined}>{usedNames}</span>
                      ) : (
                        <span className="text-muted-foreground/70">{t("resources.state.noRunningContainers")}</span>
                      )}
                    </td>
                    <td className="py-2 pl-2.5 text-right">
                      <span title={blocked ? reason : undefined} className="inline-flex">
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={blocked ? reason : t("resources.action.deleteNetwork", { name: network.name })}
                          title={blocked ? reason : t("resources.action.deleteNetwork", { name: network.name })}
                          disabled={blocked || pendingKey !== null}
                          onClick={() => onDelete(network)}
                          className={blocked ? "" : "hover:text-red-500 dark:hover:text-red-400"}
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
