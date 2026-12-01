import { cn } from "@vetta-org/ui";
import type { ReactElement } from "react";

/**
 * GitHub's own Octicons. Every class is written out literally so Tailwind's Iconify plugin
 * generates it — a class assembled at runtime would render as an empty box.
 */
const ICONS = {
    pr: "icon-[octicon--git-pull-request-16]",
    "pr-draft": "icon-[octicon--git-pull-request-draft-16]",
    issue: "icon-[octicon--issue-opened-16]",
    "issue-closed": "icon-[octicon--issue-closed-16]",
    merge: "icon-[octicon--git-merge-16]",
    branch: "icon-[octicon--git-branch-16]",
    "check-fill": "icon-[octicon--check-circle-fill-16]",
    "x-fill": "icon-[octicon--x-circle-fill-16]",
    dot: "icon-[octicon--dot-fill-16]",
    skip: "icon-[octicon--skip-16]",
    clock: "icon-[octicon--clock-16]",
    github: "icon-[octicon--mark-github-16]",
    comment: "icon-[octicon--comment-16]",
    sync: "icon-[octicon--sync-16]",
    external: "icon-[octicon--link-external-16]",
    tag: "icon-[octicon--tag-16]",
    eye: "icon-[octicon--eye-16]",
    gear: "icon-[octicon--gear-16]",
    people: "icon-[octicon--people-16]",
    inbox: "icon-[octicon--inbox-16]",
    repo: "icon-[octicon--repo-16]",
    diff: "icon-[octicon--file-diff-16]",
    check: "icon-[octicon--check-16]",
    x: "icon-[octicon--x-16]",
    sparkle: "icon-[octicon--sparkle-fill-16]",
    search: "icon-[octicon--search-16]",
    alert: "icon-[octicon--alert-16]",
    mention: "icon-[octicon--mention-16]",
    person: "icon-[octicon--person-16]",
    review: "icon-[octicon--code-review-16]",
    hourglass: "icon-[octicon--hourglass-16]",
    calendar: "icon-[octicon--calendar-16]",
    stop: "icon-[octicon--stop-16]",
    history: "icon-[octicon--history-16]",
    star: "icon-[octicon--star-16]",
    fork: "icon-[octicon--repo-forked-16]",
    law: "icon-[octicon--law-16]",
    code: "icon-[octicon--code-16]",
    package: "icon-[octicon--package-16]",
    pulse: "icon-[octicon--pulse-16]",
    "screen-full": "icon-[octicon--screen-full-16]",
    "arrow-right": "icon-[octicon--arrow-right-16]",
    sliders: "icon-[octicon--sliders-16]",
    bell: "icon-[octicon--bell-16]",
    directory: "icon-[octicon--file-directory-16]",
    commit: "icon-[octicon--git-commit-16]",
    "arrow-up": "icon-[octicon--arrow-up-16]",
    "arrow-down": "icon-[octicon--arrow-down-16]",
    "diff-plain": "icon-[octicon--diff-16]",
    "check-circle": "icon-[octicon--check-circle-16]",
    compare: "icon-[octicon--git-compare-16]",
    bulb: "icon-[octicon--light-bulb-16]",
    cloud: "icon-[octicon--cloud-16]",
    download: "icon-[octicon--download-16]",
    info: "icon-[octicon--info-16]",
    "pr-closed": "icon-[octicon--git-pull-request-closed-16]",
    "issue-reopened": "icon-[octicon--issue-reopened-16]",
    filter: "icon-[octicon--filter-16]",
    "cloud-offline": "icon-[octicon--cloud-offline-16]",
    "shield-lock": "icon-[octicon--shield-lock-16]",
    lock: "icon-[octicon--lock-16]",
    question: "icon-[octicon--question-16]",
    plug: "icon-[octicon--plug-16]",
    "sort-desc": "icon-[octicon--sort-desc-16]",
    telescope: "icon-[octicon--telescope-16]",
    key: "icon-[octicon--key-16]",
    stopwatch: "icon-[octicon--stopwatch-16]",
    "no-entry": "icon-[octicon--no-entry-16]",
    "chevron-down": "icon-[octicon--chevron-down-16]",
} as const;

export type OcticonName = keyof typeof ICONS;

export function Octicon({ name, className, label }: { name: OcticonName; className?: string; label?: string }): ReactElement {
    return (
        <span
            className={cn(ICONS[name], "inline-block size-4 shrink-0", className)}
            role={label ? "img" : undefined}
            aria-label={label}
            aria-hidden={label ? undefined : true}
        />
    );
}
