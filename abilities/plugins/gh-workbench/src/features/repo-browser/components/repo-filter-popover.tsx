import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Popover, PopoverContent, PopoverTrigger } from "@vetta-org/ui";
import type { ReactElement } from "react";
import type { Label } from "../../../domain/github-types";
import { activeFilterCount, type RepoFilter } from "../../../domain/repo-search";
import { Octicon } from "../../../shared/components/octicon";
import { PLUGIN_SCOPE_PROPS } from "../../../shared/state/plugin-scope";
import { RepoFilterFields } from "./repo-filter-fields";

/** The narrow side panel keeps advanced filters behind one button, with a count of what is on. */
export function RepoFilterPopover({
    filter,
    labels,
    onChange,
    onReset,
}: {
    filter: RepoFilter;
    labels: readonly Label[];
    onChange: (patch: Partial<RepoFilter>) => void;
    onReset: () => void;
}): ReactElement {
    const { t } = useTranslation();
    const count = activeFilterCount(filter);
    return (
        <Popover>
            <PopoverTrigger asChild>
                <Button variant={count ? "secondary" : "ghost"} size="icon-sm" aria-label={t("filter.more")} className="relative shrink-0">
                    <Octicon name="filter" />
                    {count ? (
                        <span className="absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-semibold text-primary-foreground tabular-nums">
                            {count}
                        </span>
                    ) : null}
                </Button>
            </PopoverTrigger>
            <PopoverContent align="end" {...PLUGIN_SCOPE_PROPS}>
                <div className="flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-medium">{t("filter.title")}</span>
                        {count ? (
                            <Button variant="ghost" size="xs" onClick={onReset}>
                                {t("filter.reset")}
                            </Button>
                        ) : null}
                    </div>
                    <RepoFilterFields filter={filter} labels={labels} onChange={onChange} layout="stacked" />
                </div>
            </PopoverContent>
        </Popover>
    );
}
