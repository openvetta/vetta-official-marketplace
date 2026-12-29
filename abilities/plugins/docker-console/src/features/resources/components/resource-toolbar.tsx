import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Input, INPUT_FILL_CLASS } from "@vetta-org/ui";
import type { ReactElement, ReactNode } from "react";

/** Search, the unused-only filter and the visible/total count above a resource list. */
export function ResourceToolbar({ query, onQueryChange, placeholder, unusedOnly, onUnusedOnlyChange, shown, total, children }: {
  query: string;
  onQueryChange: (value: string) => void;
  placeholder: string;
  unusedOnly: boolean;
  onUnusedOnlyChange: (value: boolean) => void;
  shown: number;
  total: number;
  children?: ReactNode;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center gap-2 py-2.5">
      <div className="relative min-w-[9rem] flex-1 sm:max-w-[15rem]">
        <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 icon-[solar--magnifier-linear] text-muted-foreground/60" />
        <Input
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Escape") onQueryChange(""); }}
          placeholder={placeholder}
          aria-label={placeholder}
          className={`${INPUT_FILL_CLASS} h-7 pr-7 pl-8`}
        />
        {query ? (
          <button
            type="button"
            aria-label={t("resources.search.clear")}
            title={t("resources.search.clear")}
            onClick={() => onQueryChange("")}
            className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-muted-foreground/60 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span aria-hidden="true" className="block size-3 icon-[solar--close-circle-linear]" />
          </button>
        ) : null}
      </div>
      <Button
        type="button"
        variant={unusedOnly ? "secondary" : "ghost"}
        size="sm"
        aria-pressed={unusedOnly}
        onClick={() => onUnusedOnlyChange(!unusedOnly)}
        className="gap-1.5"
      >
        <span aria-hidden="true" className="icon-[solar--filter-linear] size-3.5" />
        {t("resources.filter.unused")}
      </Button>
      <div className="ml-auto flex items-center gap-2">
        {children}
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground/70">{t("resources.count", { shown, total })}</span>
      </div>
    </div>
  );
}
