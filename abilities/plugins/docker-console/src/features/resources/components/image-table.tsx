import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Spin } from "@vetta-org/ui";
import { useMemo, useState, type ReactElement } from "react";
import type { ContainerSummary, ImageSummary } from "../../../domain/docker-types";
import { EmptyState } from "../../../shared/components/empty-state";
import { formatDiskBytes } from "../../../shared/formatters/quantities";
import { imageLabel, isDanglingImage, shortImageId } from "../services/cleanup-plan";
import { formatShortDate, imageUsers, summarizeNames } from "../services/resource-labels";
import { compareNumber, compareText, nextSort, textMatch, type SortState } from "../services/resource-sorting";
import { ResourceToolbar } from "./resource-toolbar";
import { SortHeader } from "./sort-header";

export function ImageTable({ images, containers, pendingKey, onDelete, onPull }: {
  images: readonly ImageSummary[];
  containers: readonly ContainerSummary[];
  pendingKey: string | null;
  onDelete: (image: ImageSummary) => void;
  onPull: (image: ImageSummary) => void;
}): ReactElement {
  const { t, locale } = useTranslation();
  const [query, setQuery] = useState("");
  const [unusedOnly, setUnusedOnly] = useState(false);
  const [sort, setSort] = useState<SortState>({ key: "size", direction: "desc" });

  const rows = useMemo(() => {
    const filtered = images.filter((image) =>
      (!unusedOnly || image.containers === 0) &&
      textMatch(query, imageLabel(image), image.repository, image.tag, image.id)
    );
    return [...filtered].sort((left, right) => {
      switch (sort.key) {
        case "name": return compareText(imageLabel(left), imageLabel(right), sort.direction);
        case "unique": return compareNumber(left.uniqueBytes, right.uniqueBytes, sort.direction);
        case "containers": return compareNumber(left.containers, right.containers, sort.direction);
        case "created": return compareText(left.createdAt, right.createdAt, sort.direction);
        default: return compareNumber(left.sizeBytes, right.sizeBytes, sort.direction);
      }
    });
  }, [images, query, unusedOnly, sort]);

  const clearFilters = (): void => { setQuery(""); setUnusedOnly(false); };
  const changeSort = (key: string): void => setSort((current) => nextSort(current, key, key === "name" || key === "created" ? "asc" : "desc"));

  if (!images.length) {
    return <EmptyState icon="icon-[solar--layers-minimalistic-linear]" title={t("resources.empty.images")} detail={t("resources.empty.imagesDetail")} />;
  }

  return (
    <div>
      <ResourceToolbar
        query={query}
        onQueryChange={setQuery}
        placeholder={t("resources.search.images")}
        unusedOnly={unusedOnly}
        onUnusedOnlyChange={setUnusedOnly}
        shown={rows.length}
        total={images.length}
      />
      {rows.length === 0 ? (
        <EmptyState icon="icon-[solar--magnifier-linear]" title={t("resources.empty.filtered")} detail={t("resources.empty.filteredDetail")}>
          <Button variant="secondary" size="sm" onClick={clearFilters}>{t("resources.empty.reset")}</Button>
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-[12px]">
            <thead>
              <tr className="border-b border-foreground/[0.08]">
                <SortHeader label={t("resources.col.image")} sortKey="name" sort={sort} onSort={changeSort} className="pr-3" />
                <SortHeader label={t("resources.col.size")} sortKey="size" sort={sort} onSort={changeSort} align="right" className="px-2.5" />
                <SortHeader label={t("resources.col.unique")} sortKey="unique" sort={sort} onSort={changeSort} align="right" className="px-2.5" />
                <SortHeader label={t("resources.col.containers")} sortKey="containers" sort={sort} onSort={changeSort} align="right" className="px-2.5" />
                <SortHeader label={t("resources.col.created")} sortKey="created" sort={sort} onSort={changeSort} className="px-2.5" />
                <th scope="col" className="py-1.5 pl-2.5 text-right text-[11px] font-medium text-muted-foreground">{t("resources.col.actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-foreground/[0.05]">
              {rows.map((image) => {
                const label = imageLabel(image);
                const dangling = isDanglingImage(image);
                const display = !image.repository
                  ? t("resources.image.dangling")
                  : !image.tag
                    ? t("resources.image.noTagName", { name: image.repository })
                    : label;
                const users = imageUsers(image, containers);
                const inUse = image.containers > 0 || users.length > 0;
                const usedNames = users.length ? summarizeNames(users, 2) : t("resources.usedByCount", { count: Math.max(image.containers, 1) });
                const inUseReason = t("resources.action.inUseCannotDelete", { names: usedNames });
                const pullable = Boolean(image.repository && image.tag);
                const pullKey = `pull-image:${label}`;
                const removeKey = `remove-image:${image.id}`;
                return (
                  <tr key={image.id} className="group transition-colors hover:bg-foreground/[0.03]">
                    <td className="py-2 pr-3">
                      <div className={`max-w-[13rem] truncate ${dangling ? "text-muted-foreground" : "text-foreground/90"}`} title={label}>{display}</div>
                      <div className="max-w-[13rem] truncate font-mono text-[10.5px] text-muted-foreground/60" title={image.id}>{shortImageId(image.id)}</div>
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2 text-right font-mono tabular-nums text-foreground/85">{formatDiskBytes(image.sizeBytes)}</td>
                    <td className="whitespace-nowrap px-2.5 py-2 text-right font-mono tabular-nums text-muted-foreground">{formatDiskBytes(image.uniqueBytes)}</td>
                    <td className="px-2.5 py-2 text-right">
                      {inUse ? (
                        <div className="flex flex-col items-end">
                          <span className="font-mono tabular-nums text-foreground/85">{Math.max(image.containers, users.length)}</span>
                          {users.length ? <span className="max-w-[8rem] truncate text-[10.5px] text-muted-foreground/70" title={users.join(", ")}>{summarizeNames(users, 1)}</span> : null}
                        </div>
                      ) : (
                        <span className="text-muted-foreground/70">{t("resources.state.unused")}</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2 text-muted-foreground" title={image.createdAt}>{formatShortDate(image.createdAt, locale)}</td>
                    <td className="py-2 pl-2.5 text-right">
                      <div className="inline-flex items-center gap-0.5">
                        {pullable ? (
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label={t("resources.action.pullImage", { name: label })}
                            title={t("resources.action.pullImage", { name: label })}
                            disabled={pendingKey !== null}
                            onClick={() => onPull(image)}
                          >
                            {pendingKey === pullKey ? (
                              <Spin size="sm" className="text-muted-foreground" />
                            ) : (
                              <span aria-hidden="true" className="icon-[solar--download-minimalistic-linear] size-3.5" />
                            )}
                          </Button>
                        ) : null}
                        <span title={inUse ? inUseReason : undefined} className="inline-flex">
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label={inUse ? inUseReason : t("resources.action.deleteImage", { name: display })}
                            title={inUse ? inUseReason : t("resources.action.deleteImage", { name: display })}
                            disabled={inUse || pendingKey !== null}
                            onClick={() => onDelete(image)}
                            className={inUse ? "" : "hover:text-red-500 dark:hover:text-red-400"}
                          >
                            {pendingKey === removeKey ? (
                              <Spin size="sm" className="text-muted-foreground" />
                            ) : (
                              <span aria-hidden="true" className="icon-[solar--trash-bin-minimalistic-linear] size-3.5" />
                            )}
                          </Button>
                        </span>
                      </div>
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
