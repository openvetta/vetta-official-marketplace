import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import { compactNumber, type RepoStats } from "../../../domain/repo-items";
import { Octicon, type OcticonName } from "../../../shared/components/octicon";
import { relativeTime } from "../../../shared/formatters/relative-time";

interface Metric {
    key: string;
    icon: OcticonName;
    value: number;
    label: string;
    href: string;
    tone?: string;
}

/** The repository at a glance: description, six headline numbers and a line of facts. */
export function RepoStatsCard({
    stats,
    hideDescription = false,
    onOpen,
}: {
    stats: RepoStats;
    /** When the description is already shown next to the repository name. */
    hideDescription?: boolean;
    onOpen: (url: string) => void;
}): ReactElement {
    const { t, locale } = useTranslation();
    const metrics: Metric[] = [
        { key: "stars", icon: "star", value: stats.stars, label: t("stats.stars"), href: `${stats.url}/stargazers`, tone: stats.viewerHasStarred ? "text-amber-500" : undefined },
        { key: "forks", icon: "fork", value: stats.forks, label: t("stats.forks"), href: `${stats.url}/forks` },
        { key: "watchers", icon: "eye", value: stats.watchers, label: t("stats.watchers"), href: `${stats.url}/watchers` },
        { key: "issues", icon: "issue", value: stats.openIssues, label: t("stats.issues"), href: `${stats.url}/issues` },
        { key: "prs", icon: "pr", value: stats.openPullRequests, label: t("stats.prs"), href: `${stats.url}/pulls` },
        { key: "discussions", icon: "comment", value: stats.discussions, label: t("stats.discussions"), href: `${stats.url}/discussions` },
    ];

    return (
        <section aria-label={t("stats.label")} className="flex flex-col gap-3 rounded-2xl bg-muted/50 p-3">
            {stats.description && !hideDescription ? <p className="m-0 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{stats.description}</p> : null}
            <div className="grid grid-cols-3 gap-1.5">
                {metrics.map((metric) => (
                    <button
                        key={metric.key}
                        type="button"
                        title={`${metric.label}: ${metric.value.toLocaleString(locale)}`}
                        onClick={() => onOpen(metric.href)}
                        className="flex flex-col items-start gap-0.5 rounded-xl bg-background/70 px-2.5 py-2 text-left transition-colors hover:bg-background"
                    >
                        <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                            <Octicon name={metric.icon} className={`size-3 ${metric.tone ?? ""}`} />
                            {metric.label}
                        </span>
                        <span className="text-[15px] leading-tight font-semibold tabular-nums">{compactNumber(metric.value, locale)}</span>
                    </button>
                ))}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-muted-foreground">
                {stats.language ? (
                    <span className="flex items-center gap-1">
                        {/* GitHub's language colour is data, so it stays an inline style. */}
                        <span className="size-2 rounded-full bg-muted-foreground" style={stats.language.color ? { backgroundColor: stats.language.color } : undefined} />
                        {stats.language.name}
                    </span>
                ) : null}
                {stats.license ? (
                    <span className="flex items-center gap-1">
                        <Octicon name="law" className="size-3" />
                        {stats.license}
                    </span>
                ) : null}
                {stats.latestRelease ? (
                    <button
                        type="button"
                        className="flex items-center gap-1 hover:text-foreground"
                        onClick={() => stats.latestRelease && onOpen(stats.latestRelease.url || `${stats.url}/releases`)}
                    >
                        <Octicon name="tag" className="size-3" />
                        {stats.latestRelease.tag}
                        {stats.latestRelease.publishedAt ? <span>· {relativeTime(stats.latestRelease.publishedAt, locale)}</span> : null}
                    </button>
                ) : null}
                {stats.pushedAt ? (
                    <span className="flex items-center gap-1">
                        <Octicon name="commit" className="size-3" />
                        {t("stats.pushed", { time: relativeTime(stats.pushedAt, locale) })}
                    </span>
                ) : null}
                {stats.isPrivate ? <span className="rounded-full bg-background/70 px-1.5 py-px">{t("stats.private")}</span> : null}
                {stats.isFork ? <span className="rounded-full bg-background/70 px-1.5 py-px">{t("stats.fork")}</span> : null}
            </div>
        </section>
    );
}
