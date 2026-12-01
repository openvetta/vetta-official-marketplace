import { useTranslation } from "@vetta-org/plugin-sdk";
import { SELECT_TRIGGER_CLASS, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch, cn } from "@vetta-org/ui";
import type { ReactElement, ReactNode } from "react";
import type { Label } from "../../../domain/github-types";
import type { AssigneeFilter, KindFilter, RepoFilter, SortOrder } from "../../../domain/repo-search";
import { PLUGIN_SCOPE_PROPS } from "../../../shared/state/plugin-scope";

const ANY_LABEL = "__any__";

function Field({ label, stacked, children }: { label: string; stacked: boolean; children: ReactNode }): ReactElement {
    if (!stacked) return <>{children}</>;
    return (
        <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-2">
            <span className="text-[11px] text-muted-foreground">{label}</span>
            {children}
        </div>
    );
}

/**
 * Kind, label, assignee, author and sort. `inline` lays them out in a row (workbench);
 * `stacked` puts each on its own labelled line (side-panel popover).
 */
export function RepoFilterFields({
    filter,
    labels,
    onChange,
    layout,
}: {
    filter: RepoFilter;
    labels: readonly Label[];
    onChange: (patch: Partial<RepoFilter>) => void;
    layout: "inline" | "stacked";
}): ReactElement {
    const { t } = useTranslation();
    const stacked = layout === "stacked";
    const trigger = cn(SELECT_TRIGGER_CLASS, "h-7 text-xs", stacked ? "w-full" : "max-w-44");
    return (
        <div className={stacked ? "flex flex-col gap-2" : "flex flex-wrap items-center gap-2"}>
            <Field label={t("filter.kind")} stacked={stacked}>
                <Select value={filter.kind} onValueChange={(value) => onChange({ kind: value as KindFilter })}>
                    <SelectTrigger aria-label={t("filter.kind")} className={trigger}>
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent {...PLUGIN_SCOPE_PROPS}>
                        <SelectItem value="all">{t("board.kind.all")}</SelectItem>
                        <SelectItem value="issue">{t("board.kind.issue")}</SelectItem>
                        <SelectItem value="pr">{t("board.kind.pr")}</SelectItem>
                    </SelectContent>
                </Select>
            </Field>
            <Field label={t("filter.label")} stacked={stacked}>
                <Select value={filter.label ?? ANY_LABEL} onValueChange={(value) => onChange({ label: value === ANY_LABEL ? null : value })}>
                    <SelectTrigger aria-label={t("filter.label")} className={trigger}>
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent {...PLUGIN_SCOPE_PROPS} className="max-h-72">
                        <SelectItem value={ANY_LABEL}>{t("filter.label.any")}</SelectItem>
                        {labels.map((label) => (
                            <SelectItem key={label.name} value={label.name}>
                                <span className="flex items-center gap-1.5">
                                    {/* Label colours are data from GitHub. */}
                                    <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: `#${label.color || "888"}` }} />
                                    <span className="truncate">{label.name}</span>
                                </span>
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </Field>
            <Field label={t("filter.assignee")} stacked={stacked}>
                <Select value={filter.assignee} onValueChange={(value) => onChange({ assignee: value as AssigneeFilter })}>
                    <SelectTrigger aria-label={t("filter.assignee")} className={trigger}>
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent {...PLUGIN_SCOPE_PROPS}>
                        <SelectItem value="any">{t("filter.assignee.any")}</SelectItem>
                        <SelectItem value="me">{t("filter.assignee.me")}</SelectItem>
                        <SelectItem value="none">{t("filter.assignee.none")}</SelectItem>
                    </SelectContent>
                </Select>
            </Field>
            <Field label={t("filter.sort")} stacked={stacked}>
                <Select value={filter.sort} onValueChange={(value) => onChange({ sort: value as SortOrder })}>
                    <SelectTrigger aria-label={t("filter.sort")} className={trigger}>
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent {...PLUGIN_SCOPE_PROPS}>
                        <SelectItem value="updated">{t("filter.sort.updated")}</SelectItem>
                        <SelectItem value="created">{t("filter.sort.created")}</SelectItem>
                        <SelectItem value="comments">{t("filter.sort.comments")}</SelectItem>
                    </SelectContent>
                </Select>
            </Field>
            <label className={cn("flex items-center gap-1.5 text-xs text-muted-foreground", stacked && "pt-1")}>
                <Switch checked={filter.mine} onCheckedChange={(mine) => onChange({ mine })} aria-label={t("filter.mine")} />
                {t("filter.mine")}
            </label>
        </div>
    );
}
