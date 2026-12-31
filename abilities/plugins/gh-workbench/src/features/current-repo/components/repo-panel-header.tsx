import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import type { ReactElement } from "react";
import { Octicon } from "../../../shared/components/octicon";

/** Repository name plus refresh / open-in-workbench; a slim bar when docked, a page title when `wide`. */
export function RepoPanelHeader({
    repo,
    description,
    wide,
    loading,
    onRefresh,
    onBrowse,
}: {
    repo: string;
    /** Shown under the name when `wide`; `undefined` while it is still loading. */
    description: string | null | undefined;
    wide: boolean;
    loading: boolean;
    onRefresh: () => void;
    onBrowse: () => void;
}): ReactElement {
    const { t } = useTranslation();
    const buttonSize = wide ? "icon-sm" : "icon-xs";
    const actions = (
        <>
            <Button variant="ghost" size={buttonSize} aria-label={t("view.refresh")} onClick={onRefresh} disabled={loading}>
                <Octicon name="sync" className={loading ? "animate-spin" : undefined} />
            </Button>
            <Button variant="ghost" size={buttonSize} aria-label={t("repo.browseInWorkbench")} title={t("repo.browseInWorkbench")} onClick={onBrowse}>
                <Octicon name="screen-full" />
            </Button>
        </>
    );

    if (!wide) {
        return (
            <header className="flex items-center gap-1 px-3 pt-3 pb-2">
                <Octicon name="repo" className="text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate text-xs font-medium">{repo}</span>
                {actions}
            </header>
        );
    }

    return (
        <header className="flex items-center gap-3 pb-6">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                <Octicon name="repo" className="size-[18px]" />
            </span>
            <div className="min-w-0 flex-1">
                <h2 className="m-0 truncate text-lg leading-tight font-semibold">{repo}</h2>
                {description ? (
                    <p className="m-0 mt-1 truncate text-xs text-muted-foreground" title={description}>
                        {description}
                    </p>
                ) : description === undefined ? (
                    <div className="mt-2 h-3 w-64 max-w-full animate-pulse rounded-full bg-muted" aria-hidden />
                ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1">{actions}</div>
        </header>
    );
}
