import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type { SortState } from "../services/resource-sorting";

/** A clickable table column heading that flips ascending/descending order. */
export function SortHeader({ label, sortKey, sort, onSort, align = "left", className = "" }: {
  label: string;
  sortKey: string;
  sort: SortState;
  onSort: (key: string) => void;
  align?: "left" | "right";
  className?: string;
}): ReactElement {
  const { t } = useTranslation();
  const active = sort.key === sortKey;
  const arrow = active
    ? sort.direction === "asc" ? "icon-[solar--alt-arrow-up-linear]" : "icon-[solar--alt-arrow-down-linear]"
    : "icon-[solar--sort-vertical-linear]";
  return (
    <th
      scope="col"
      aria-sort={active ? (sort.direction === "asc" ? "ascending" : "descending") : "none"}
      className={`py-1.5 text-[11px] font-medium text-muted-foreground ${align === "right" ? "text-right" : "text-left"} ${className}`}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        aria-label={t("resources.sort.by", { column: label })}
        className={`group/th inline-flex items-center gap-1 rounded outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring ${align === "right" ? "flex-row-reverse" : ""}`}
      >
        {label}
        <span aria-hidden="true" className={`size-3 shrink-0 ${arrow} ${active ? "opacity-80" : "opacity-0 group-hover/th:opacity-40"}`} />
      </button>
    </th>
  );
}
