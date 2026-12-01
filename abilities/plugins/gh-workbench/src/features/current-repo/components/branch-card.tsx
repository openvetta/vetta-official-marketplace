import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, cn } from "@vetta-org/ui";
import type { ReactElement, ReactNode } from "react";
import { isCiFailing, type WorkItem } from "../../../domain/github-types";
import { buildBranchStepPrompt, buildCreatePrPrompt, buildHandoffPrompt } from "../../../domain/handoff-prompts";
import { suggestForBranch, type BranchStatus, type BranchSuggestion } from "../../../domain/local-branch";
import { ChecksList } from "../../workbench/components/checks-list";
import { useItemDetail } from "../../workbench/hooks/use-item-detail";
import { CiBadge } from "../../../shared/components/ci-badge";
import { ItemKindIcon } from "../../../shared/components/item-kind-icon";
import { Octicon, type OcticonName } from "../../../shared/components/octicon";
import { ReviewBadge } from "../../../shared/components/review-badge";
import { relativeTime } from "../../../shared/formatters/relative-time";
import type { WorkbenchDeps } from "../../../shared/state/workbench-deps";

type Tone = "emerald" | "amber" | "sky" | "violet" | "muted";

const TONE: Record<Tone, string> = {
    emerald: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
    amber: "bg-amber-500/14 text-amber-700 dark:text-amber-400",
    sky: "bg-sky-500/12 text-sky-600 dark:text-sky-400",
    violet: "bg-violet-500/12 text-violet-600 dark:text-violet-400",
    muted: "bg-background/70 text-muted-foreground",
};

/** One headline state for the branch, most pressing first. */
function branchState(status: BranchStatus): { tone: Tone; icon: OcticonName; key: string; count?: number } {
    if (status.changed > 0) return { tone: "amber", icon: "diff-plain", key: "branch.state.dirty", count: status.changed };
    if ((status.behind ?? 0) > 0) return { tone: "sky", icon: "arrow-down", key: "branch.state.behind", count: status.behind ?? 0 };
    if (status.upstream === null) return { tone: "muted", icon: "cloud", key: "branch.state.local" };
    if ((status.ahead ?? 0) > 0) return { tone: "violet", icon: "arrow-up", key: "branch.state.ahead", count: status.ahead ?? 0 };
    return { tone: "emerald", icon: "check-circle", key: "branch.state.synced" };
}

function Counter({ icon, label, value, active }: { icon: OcticonName; label: string; value: number | null; active: boolean }): ReactElement {
    return (
        <div className={cn("flex flex-col gap-0.5 rounded-xl px-2.5 py-2", active ? "bg-background" : "bg-background/50")}>
            <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                <Octicon name={icon} className="size-3" />
                {label}
            </span>
            <span className={cn("text-[15px] leading-tight font-semibold tabular-nums", !active && "text-muted-foreground/70")}>{value ?? "—"}</span>
        </div>
    );
}

/** The highlighted "do this next" block. */
function NextStep({ icon, title, body, action }: { icon: OcticonName; title: string; body: string; action?: ReactNode }): ReactElement {
    return (
        <div className="flex flex-col gap-2.5 rounded-xl bg-background p-3">
            <div className="flex items-start gap-2.5">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary">
                    <Octicon name={icon} className="size-3.5" />
                </span>
                <div className="min-w-0">
                    <p className="m-0 text-[12px] font-medium">{title}</p>
                    <p className="m-0 mt-0.5 text-[11px] leading-relaxed text-muted-foreground">{body}</p>
                </div>
            </div>
            {action ? <div className="flex flex-wrap gap-1.5 pl-[38px]">{action}</div> : null}
        </div>
    );
}

/**
 * The folder's working copy: branch, sync state against its remote, uncommitted work and the
 * last commit — then either its pull request or the most useful next step. AI suggestions go
 * into the conversation's input (not sent), since the user is already in a session here.
 */
export function BranchCard({
    deps,
    repo,
    status,
    defaultBranch,
    pr,
}: {
    deps: WorkbenchDeps;
    repo: string;
    status: BranchStatus;
    defaultBranch: string | null;
    pr: WorkItem | null;
}): ReactElement {
    const { t, locale } = useTranslation();
    const { detail } = useItemDetail(deps.store, pr, (error) => deps.notify({ message: t("detail.loadFailed"), error }));
    const onDefault = defaultBranch !== null && status.name === defaultBranch;
    const state = branchState(status);

    return (
        <section aria-label={t("branch.label")} className="flex flex-col gap-3 rounded-2xl bg-muted/50 p-3">
            <header className="flex items-start gap-2.5">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-background text-foreground">
                    <Octicon name="branch" />
                </span>
                <div className="min-w-0 flex-1">
                    <p className="m-0 truncate font-mono text-[13px] font-semibold" title={status.name}>
                        {status.name}
                    </p>
                    <p className="m-0 mt-0.5 flex items-center gap-1 truncate text-[11px] text-muted-foreground">
                        {onDefault ? (
                            t("branch.default")
                        ) : (
                            <>
                                <Octicon name="arrow-right" className="size-3" />
                                {t("branch.into", { base: defaultBranch ?? "—" })}
                            </>
                        )}
                        {status.upstream ? <span className="truncate font-mono">· {status.upstream}</span> : null}
                    </p>
                </div>
                <span className={cn("flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium", TONE[state.tone])}>
                    <Octicon name={state.icon} className="size-3" />
                    {t(state.key, { count: state.count ?? 0 })}
                </span>
            </header>

            <div className="grid grid-cols-3 gap-1.5">
                <Counter icon="arrow-up" label={t("branch.ahead")} value={status.ahead} active={(status.ahead ?? 0) > 0} />
                <Counter icon="arrow-down" label={t("branch.behind")} value={status.behind} active={(status.behind ?? 0) > 0} />
                <Counter icon="diff-plain" label={t("branch.changed")} value={status.changed} active={status.changed > 0} />
            </div>

            {status.lastCommit ? (
                <p className="m-0 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <Octicon name="commit" className="size-3.5 shrink-0" />
                    <span className="min-w-0 flex-1 truncate text-foreground/80" title={status.lastCommit.subject}>
                        {status.lastCommit.subject}
                    </span>
                    <span className="shrink-0">{relativeTime(status.lastCommit.at, locale)}</span>
                </p>
            ) : null}

            {pr ? (
                <PullRequestBlock deps={deps} pr={pr} detail={detail} />
            ) : (
                <SuggestionBlock
                    suggestion={suggestForBranch(status, defaultBranch)}
                    status={status}
                    onInsert={(step) => {
                        if (step === "create-pr" || step === "push-and-pr") deps.insertPrompt(buildCreatePrPrompt({ repo, branch: status.name, locale }));
                        else if (step === "commit-and-pr" || step === "pull")
                            deps.insertPrompt(buildBranchStepPrompt({ step, repo, branch: status.name, onDefaultBranch: onDefault, locale }));
                    }}
                />
            )}
        </section>
    );
}

function SuggestionBlock({
    suggestion,
    status,
    onInsert,
}: {
    suggestion: BranchSuggestion;
    status: BranchStatus;
    onInsert: (step: BranchSuggestion) => void;
}): ReactElement {
    const { t } = useTranslation();
    const icon: Record<BranchSuggestion, OcticonName> = {
        "commit-and-pr": "pr",
        pull: "download",
        "push-and-pr": "cloud",
        "create-pr": "pr",
        clean: "check-circle",
    };
    const params = { changed: status.changed, behind: status.behind ?? 0, ahead: status.ahead ?? 0 };
    return (
        <NextStep
            icon={icon[suggestion]}
            title={t(`branch.next.${suggestion}.title`, params)}
            body={t(`branch.next.${suggestion}.body`, params)}
            action={
                suggestion === "clean" ? undefined : (
                    <Button size="sm" variant="primary" onClick={() => onInsert(suggestion)}>
                        <Octicon name="sparkle" />
                        {t(`branch.next.${suggestion}.action`)}
                    </Button>
                )
            }
        />
    );
}

function PullRequestBlock({ deps, pr, detail }: { deps: WorkbenchDeps; pr: WorkItem; detail: ReturnType<typeof useItemDetail>["detail"] }): ReactElement {
    const { t, locale } = useTranslation();
    const failing = isCiFailing(pr.ci);
    const changes = pr.reviewDecision === "CHANGES_REQUESTED";
    const suggest = (kind: "fix-ci" | "address-review") => deps.insertPrompt(buildHandoffPrompt({ kind, item: pr, detail, inClone: true, locale }));
    return (
        <div className="flex flex-col gap-2.5 rounded-xl bg-background p-3">
            <button
                type="button"
                className="flex items-start gap-2 rounded-lg text-left transition-opacity hover:opacity-80"
                onClick={() => deps.store.openPreview({ item: pr, inClone: true })}
            >
                <span className="pt-0.5">
                    <ItemKindIcon kind="pr" draft={pr.isDraft} />
                </span>
                <span className="min-w-0 flex-1 text-[12px] leading-snug font-medium">
                    {pr.title} <span className="font-normal text-muted-foreground">#{pr.number}</span>
                </span>
                <CiBadge ci={pr.ci} />
            </button>
            <div className="flex flex-wrap items-center gap-1.5 pl-6">
                <ReviewBadge decision={pr.reviewDecision} />
                <span className="text-[11px] text-muted-foreground tabular-nums">
                    <span className="text-emerald-600 dark:text-emerald-400">+{pr.additions}</span> <span className="text-red-600 dark:text-red-400">-{pr.deletions}</span> ·{" "}
                    {t("repo.files", { count: pr.changedFiles })}
                </span>
            </div>
            {detail?.checks.length ? (
                <div className="max-h-48 overflow-y-auto pl-6">
                    <ChecksList checks={detail.checks} onOpen={deps.openExternal} />
                </div>
            ) : null}
            <div className="flex flex-wrap gap-1.5 pl-6">
                {failing ? (
                    <Button size="sm" variant="primary" onClick={() => suggest("fix-ci")}>
                        <Octicon name="sparkle" />
                        {t("handoff.fix-ci")}
                    </Button>
                ) : null}
                {changes ? (
                    <Button size="sm" variant={failing ? "secondary" : "primary"} onClick={() => suggest("address-review")}>
                        <Octicon name="sparkle" />
                        {t("handoff.address-review")}
                    </Button>
                ) : null}
                <Button size="sm" variant="ghost" onClick={() => deps.openExternal(pr.url)}>
                    <Octicon name="external" />
                    {t("detail.openOnGithub")}
                </Button>
            </div>
        </div>
    );
}
