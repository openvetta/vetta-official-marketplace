import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import { compactNumber, type RepoStats } from "../../../domain/repo-items";
import { Octicon, type OcticonName } from "../../../shared/components/octicon";

/** One quiet line of facts under the repository name in the repository view. */
export function RepoSummary({ stats, onOpen }: { stats: RepoStats; onOpen: (url: string) => void }): ReactElement {
    const { t, locale } = useTranslation();
    const facts: Array<{ icon: OcticonName; label: string; value: number; href: string }> = [
        { icon: "star", label: t("stats.stars"), value: stats.stars, href: `${stats.url}/stargazers` },
        { icon: "fork", label: t("stats.forks"), value: stats.forks, href: `${stats.url}/forks` },
        { icon: "issue", label: t("stats.issues"), value: stats.openIssues, href: `${stats.url}/issues` },
        { icon: "pr", label: t("stats.prs"), value: stats.openPullRequests, href: `${stats.url}/pulls` },
    ];
    return (
        <div className="flex flex-col gap-1.5">
            {stats.description ? <p className="m-0 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{stats.description}</p> : null}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                {facts.map((fact) => (
                    <button
                        key={fact.icon}
                        type="button"
                        title={`${fact.label}: ${fact.value.toLocaleString(locale)}`}
                        onClick={() => onOpen(fact.href)}
                        className="flex items-center gap-1 rounded transition-colors hover:text-foreground"
                    >
                        <Octicon name={fact.icon} className="size-3" />
                        <span className="font-medium text-foreground tabular-nums">{compactNumber(fact.value, locale)}</span>
                        {fact.label}
                    </button>
                ))}
                {stats.language ? (
                    <span className="flex items-center gap-1">
                        <span className="size-2 rounded-full bg-muted-foreground" style={stats.language.color ? { backgroundColor: stats.language.color } : undefined} />
                        {stats.language.name}
                    </span>
                ) : null}
                {stats.isPrivate ? (
                    <span className="flex items-center gap-1">
                        <Octicon name="lock" className="size-3" />
                        {t("stats.private")}
                    </span>
                ) : null}
            </div>
        </div>
    );
}
