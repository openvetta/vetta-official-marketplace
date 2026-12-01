import { useTranslation } from "@vetta-org/plugin-sdk";
import { INPUT_FILL_CLASS, Input, SELECT_TRIGGER_CLASS, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch } from "@vetta-org/ui";
import { useMemo, useState, type ReactElement } from "react";
import { isCiFailing, type WorkItem } from "../../../domain/github-types";
import { EmptyState } from "../../../shared/components/empty-state";
import { ItemSection } from "./item-section";
import { PLUGIN_SCOPE_PROPS } from "../../../shared/state/plugin-scope";

type KindFilter = "all" | "pr" | "issue";
const ALL_REPOS = "__all__";

/** Every open item in the configured scope, grouped by repository, with quick filters. */
export function BoardPanel({
    items,
    total,
    hasScopes,
    selectedKey,
    onSelect,
}: {
    items: WorkItem[];
    total: number;
    hasScopes: boolean;
    selectedKey: string | null;
    onSelect: (item: WorkItem) => void;
}): ReactElement {
    const { t } = useTranslation();
    const [repo, setRepo] = useState(ALL_REPOS);
    const [kind, setKind] = useState<KindFilter>("all");
    const [query, setQuery] = useState("");
    const [hideDrafts, setHideDrafts] = useState(false);
    const [failingOnly, setFailingOnly] = useState(false);

    const repos = useMemo(() => [...new Set(items.map((item) => item.repo))].sort(), [items]);
    const filtered = useMemo(() => {
        const needle = query.trim().toLowerCase();
        return items.filter(
            (item) =>
                (repo === ALL_REPOS || item.repo === repo) &&
                (kind === "all" || item.kind === kind) &&
                (!hideDrafts || !item.isDraft) &&
                (!failingOnly || isCiFailing(item.ci)) &&
                (!needle ||
                    item.title.toLowerCase().includes(needle) ||
                    `#${item.number}`.includes(needle) ||
                    (item.author ?? "").toLowerCase().includes(needle) ||
                    item.labels.some((label) => label.name.toLowerCase().includes(needle))),
        );
    }, [items, repo, kind, query, hideDrafts, failingOnly]);
    const grouped = useMemo(() => {
        const groups = new Map<string, WorkItem[]>();
        for (const item of filtered) groups.set(item.repo, [...(groups.get(item.repo) ?? []), item]);
        return [...groups.entries()];
    }, [filtered]);

    return (
        <div className="flex flex-col">
            <div className="flex flex-wrap items-center gap-2 px-2 pt-1 pb-2">
                <Input
                    aria-label={t("board.search")}
                    placeholder={t("board.search")}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    className={`${INPUT_FILL_CLASS} h-7 w-48`}
                />
                <Select value={repo} onValueChange={setRepo}>
                    <SelectTrigger aria-label={t("board.repo")} className={`${SELECT_TRIGGER_CLASS} h-7 max-w-56`}>
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent {...PLUGIN_SCOPE_PROPS}>
                        <SelectItem value={ALL_REPOS}>{t("board.allRepos")}</SelectItem>
                        {repos.map((name) => (
                            <SelectItem key={name} value={name}>
                                {name}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                <Select value={kind} onValueChange={(value) => setKind(value as KindFilter)}>
                    <SelectTrigger aria-label={t("board.kind")} className={`${SELECT_TRIGGER_CLASS} h-7`}>
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent {...PLUGIN_SCOPE_PROPS}>
                        <SelectItem value="all">{t("board.kind.all")}</SelectItem>
                        <SelectItem value="pr">{t("board.kind.pr")}</SelectItem>
                        <SelectItem value="issue">{t("board.kind.issue")}</SelectItem>
                    </SelectContent>
                </Select>
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Switch checked={hideDrafts} onCheckedChange={setHideDrafts} aria-label={t("board.hideDrafts")} />
                    {t("board.hideDrafts")}
                </label>
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Switch checked={failingOnly} onCheckedChange={setFailingOnly} aria-label={t("board.failingOnly")} />
                    {t("board.failingOnly")}
                </label>
            </div>
            {!hasScopes ? <p className="m-0 px-2 text-[11px] text-muted-foreground">{t("board.noScopes")}</p> : null}
            {total > items.length ? (
                <p className="m-0 px-2 text-[11px] text-muted-foreground">{t("board.truncated", { shown: items.length, total })}</p>
            ) : null}
            {grouped.length ? (
                grouped.map(([name, list]) => (
                    <ItemSection
                        key={name}
                        title={name}
                        entries={list.map((item) => ({ item }))}
                        selectedKey={selectedKey}
                        showCommunity
                        onSelect={onSelect}
                    />
                ))
            ) : (
                <EmptyState icon="search" title={t("board.empty")}>
                    {t("board.empty.body")}
                </EmptyState>
            )}
        </div>
    );
}
