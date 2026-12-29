import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Spin } from "@vetta-org/ui";
import { useMemo, useState, type ReactElement } from "react";
import type { BuildCacheEntry } from "../../../domain/docker-types";
import { EmptyState } from "../../../shared/components/empty-state";
import { formatDiskBytes } from "../../../shared/formatters/quantities";
import { formatShortDate } from "../services/resource-labels";
import { compareNumber, compareText, nextSort, textMatch, type SortState } from "../services/resource-sorting";
import { ResourceToolbar } from "./resource-toolbar";
import { SortHeader } from "./sort-header";

export function BuildCacheTable({ entries, pendingKey, canClean, onClean }: {
  entries: readonly BuildCacheEntry[];
  pendingKey: string | null;
  canClean: boolean;
  onClean: () => void;
}): ReactElement {
  const { t, locale } = useTranslation();
  const [query, setQuery] = useState("");
  const [unusedOnly, setUnusedOnly] = useState(false);
  const [sort, setSort] = useState<SortState>({ key: "size", direction: "desc" });

  const rows = useMemo(() => {
    const filtered = entries.filter((entry) =>
      (!unusedOnly || !entry.inUse) &&
      textMatch(query, entry.description, entry.id)
    );
    return [...filtered].sort((left, right) => {
      switch (sort.key) {
        case "description": return compareText(left.description, right.description, sort.direction);
        case "state": return compareNumber(left.inUse ? 1 : 0, right.inUse ? 1 : 0, sort.direction);
        case "lastUsed": return compareText(left.lastUsedAt, right.lastUsedAt, sort.direction);
        default: return compareNumber(left.sizeBytes, right.sizeBytes, sort.direction);
      }
    });
  }, [entries, query, unusedOnly, sort]);

  const clearFilters = (): void => { setQuery(""); setUnusedOnly(false); };
  const changeSort = (key: string): void => setSort((current) => nextSort(current, key, key === "description" ? "asc" : "desc"));
  const cleaning = pendingKey === "prune:build-cache";

  if (!entries.length) {
    return <EmptyState icon="icon-[solar--archive-minimalistic-linear]" title={t("resources.empty.buildCache")} detail={t("resources.empty.buildCacheDetail")} />;
  }

  return (
    <div>
      <ResourceToolbar
        query={query}
        onQueryChange={setQuery}
        placeholder={t("resources.search.buildCache")}
        unusedOnly={unusedOnly}
        onUnusedOnlyChange={setUnusedOnly}
        shown={rows.length}
        total={entries.length}
      >
        {canClean ? (
          <Button variant="secondary" size="sm" disabled={pendingKey !== null} onClick={onClean}>
            {cleaning ? <Spin size="sm" className="text-muted-foreground" /> : <span aria-hidden="true" className="icon-[solar--broom-linear] size-3.5" />}
            {cleaning ? t("resources.cleanup.busy") : t("resources.action.clearBuildCache")}
          </Button>
        ) : null}
      </ResourceToolbar>
      {rows.length === 0 ? (
        <EmptyState icon="icon-[solar--magnifier-linear]" title={t("resources.empty.filtered")} detail={t("resources.empty.filteredDetail")}>
          <Button variant="secondary" size="sm" onClick={clearFilters}>{t("resources.empty.reset")}</Button>
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-[12px]">
            <thead>
              <tr className="border-b border-foreground/[0.08]">
                <SortHeader label={t("resources.col.cache")} sortKey="description" sort={sort} onSort={changeSort} className="pr-3" />
                <SortHeader label={t("resources.col.size")} sortKey="size" sort={sort} onSort={changeSort} align="right" className="px-2.5" />
                <SortHeader label={t("resources.col.state")} sortKey="state" sort={sort} onSort={changeSort} className="px-2.5" />
                <SortHeader label={t("resources.col.lastUsed")} sortKey="lastUsed" sort={sort} onSort={changeSort} className="px-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-foreground/[0.05]">
              {rows.map((entry) => (
                <tr key={entry.id} className="transition-colors hover:bg-foreground/[0.03]">
                  <td className="py-2 pr-3">
                    <div className="max-w-[18rem] truncate text-foreground/90" title={entry.description}>{entry.description || "—"}</div>
                    <div className="max-w-[18rem] truncate font-mono text-[10.5px] text-muted-foreground/60" title={`${entry.id} · ${entry.type}`}>{entry.id} · {entry.type}</div>
                  </td>
                  <td className="whitespace-nowrap px-2.5 py-2 text-right font-mono tabular-nums text-foreground/85">{formatDiskBytes(entry.sizeBytes)}</td>
                  <td className="whitespace-nowrap px-2.5 py-2 text-muted-foreground">
                    {entry.inUse ? t("resources.state.inUse") : t("resources.state.unused")}
                    {entry.shared ? ` · ${t("resources.state.shared")}` : ""}
                  </td>
                  <td className="whitespace-nowrap px-2.5 py-2 text-muted-foreground" title={entry.lastUsedAt}>{formatShortDate(entry.lastUsedAt, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
