import { isCiFailing, type WorkItem } from "./github-types";
import type { ItemDetail } from "./item-detail";

export type HandoffKind = "review" | "fix-ci" | "address-review" | "draft-reply" | "triage" | "resolve";

export interface HandoffInput {
    kind: HandoffKind;
    item: WorkItem;
    detail: ItemDetail | null;
    /** Whether the session runs inside a clone of the repository. */
    inClone: boolean;
    locale: string;
}

const zh = (locale: string) => locale.toLowerCase().startsWith("zh");

/** Which hand-offs make sense for an item, most useful first. */
export function handoffKinds(item: WorkItem, viewer: string | null): HandoffKind[] {
    // Finished items only need a reply (e.g. answering a question after the fact).
    if (item.state !== "open") return ["draft-reply"];
    if (item.kind === "issue") return ["triage", "draft-reply", "resolve"];
    const mine = viewer !== null && item.author === viewer;
    const kinds: HandoffKind[] = [];
    if (mine && isCiFailing(item.ci)) kinds.push("fix-ci");
    if (mine && item.reviewDecision === "CHANGES_REQUESTED") kinds.push("address-review");
    if (!mine) kinds.push("review");
    kinds.push("draft-reply");
    return kinds;
}

function failingChecks(detail: ItemDetail | null): string[] {
    return (detail?.checks ?? []).filter((check) => check.outcome === "failure").map((check) => check.name);
}

function contextLines(input: HandoffInput): string[] {
    const { item, detail } = input;
    const cn = zh(input.locale);
    const lines = [`- ${cn ? "链接" : "Link"}: ${item.url}`];
    if (item.author) lines.push(`- ${cn ? "作者" : "Author"}: @${item.author} (${item.authorAssociation})`);
    if (item.kind === "pr") {
        lines.push(`- ${cn ? "分支" : "Branch"}: ${item.headRef ?? "?"} → ${item.baseRef ?? "?"}${item.isDraft ? " (Draft)" : ""}`);
        lines.push(`- ${cn ? "改动" : "Changes"}: ${item.changedFiles} ${cn ? "个文件" : "files"}, +${item.additions} / -${item.deletions}`);
        const failing = failingChecks(detail);
        if (item.ci) lines.push(`- CI: ${item.ci}${failing.length ? ` (${failing.join(", ")})` : ""}`);
        if (item.reviewDecision) lines.push(`- Review: ${item.reviewDecision}`);
    }
    if (item.state !== "open") {
        const state = item.state === "merged" ? (cn ? "已合并" : "merged") : cn ? "已关闭" : "closed";
        lines.push(`- ${cn ? "状态" : "State"}: ${state}${item.closedAt ? ` (${item.closedAt.slice(0, 10)})` : ""}`);
    }
    if (item.labels.length) lines.push(`- ${cn ? "标签" : "Labels"}: ${item.labels.map((label) => label.name).join(", ")}`);
    return lines;
}

function cloneStep(input: HandoffInput): string | null {
    if (input.inClone) return null;
    return zh(input.locale)
        ? `当前目录不是 ${input.item.repo} 的克隆。需要读代码时，先用 \`gh repo clone ${input.item.repo}\` 克隆到当前目录下再进入。`
        : `This folder is not a clone of ${input.item.repo}. If you need the code, run \`gh repo clone ${input.item.repo}\` here first and work inside it.`;
}

/** The prompt sent to a fresh session when the user hands an item to the AI. */
export function buildHandoffPrompt(input: HandoffInput): string {
    const { item } = input;
    const cn = zh(input.locale);
    const ref = `${item.repo}#${item.number}`;
    const target = item.kind === "pr" ? "PR" : "Issue";
    const header = cn ? `${target} ${ref}「${item.title}」` : `${target} ${ref} "${item.title}"`;
    const clone = cloneStep(input);
    const steps: string[] = [];
    let intro: string;
    let guard: string;

    switch (input.kind) {
        case "review":
            intro = cn ? `请审查 ${header}。` : `Please review ${header}.`;
            steps.push(
                ...(cn
                    ? [
                          `用 \`gh pr checkout ${item.number}\` 切到这个 PR；工作区有未提交改动时先告诉我，不要丢弃。`,
                          `CI 未通过时先用 \`gh pr checks ${item.number}\` 和失败任务的日志定位原因。`,
                          "按改动范围审查：正确性、边界情况、安全、测试覆盖，以及是否符合仓库已有约定。",
                          "输出审查意见草稿：按严重程度分级，每条指出文件和行号，并给出修改建议。",
                      ]
                    : [
                          `Check out the PR with \`gh pr checkout ${item.number}\`; if the working tree has uncommitted changes, tell me instead of discarding them.`,
                          `If CI is not green, use \`gh pr checks ${item.number}\` and the failing job logs to find the cause first.`,
                          "Review the change for correctness, edge cases, security, test coverage and consistency with the repository's conventions.",
                          "Write a draft review grouped by severity, citing file and line for each point with a suggested fix.",
                      ]),
            );
            guard = cn
                ? "只给草稿：不要发表评论、approve、request changes 或合并，等我确认。"
                : "Draft only: do not post comments, approve, request changes or merge until I confirm.";
            break;
        case "fix-ci":
            intro = cn ? `我的 ${header} CI 失败了，请修复。` : `CI is failing on my ${header}. Please fix it.`;
            steps.push(
                ...(cn
                    ? [
                          `用 \`gh pr checkout ${item.number}\` 切到这个分支。`,
                          `用 \`gh pr checks ${item.number}\` 和 \`gh run view --log-failed\` 找到失败原因。`,
                          "修复问题，并在本地运行相关测试或检查确认通过。",
                      ]
                    : [
                          `Check out the branch with \`gh pr checkout ${item.number}\`.`,
                          `Find the cause with \`gh pr checks ${item.number}\` and \`gh run view --log-failed\`.`,
                          "Fix it and run the relevant tests or checks locally to confirm.",
                      ]),
            );
            guard = cn ? "提交和推送前先给我看改动并等我确认。" : "Show me the changes and wait for my go-ahead before committing or pushing.";
            break;
        case "address-review":
            intro = cn ? `${header} 被要求修改，请处理 review 意见。` : `Changes were requested on ${header}. Please address the review.`;
            steps.push(
                ...(cn
                    ? [
                          `用 \`gh pr checkout ${item.number}\` 切到这个分支，用 \`gh pr view ${item.number} --comments\` 和 \`gh api repos/${item.repo}/pulls/${item.number}/comments\` 读取全部 review 意见。`,
                          "逐条判断：同意的直接修改，有异议的说明理由。",
                          "修改后运行相关测试。",
                      ]
                    : [
                          `Check out the branch with \`gh pr checkout ${item.number}\` and read every review comment via \`gh pr view ${item.number} --comments\` and \`gh api repos/${item.repo}/pulls/${item.number}/comments\`.`,
                          "Address each point: fix what you agree with, explain where you disagree.",
                          "Run the relevant tests after the changes.",
                      ]),
            );
            guard = cn
                ? "提交、推送或回复 review 前先给我看，等我确认。"
                : "Show me before committing, pushing or replying to reviewers, and wait for my confirmation.";
            break;
        case "draft-reply":
            intro = cn ? `帮我起草对 ${header} 的回复。` : `Help me draft a reply on ${header}.`;
            steps.push(
                ...(cn
                    ? [
                          `用 \`gh ${item.kind === "pr" ? "pr" : "issue"} view ${item.number} -R ${item.repo} --comments\` 读取正文和全部讨论。`,
                          "弄清对方最新的问题或诉求，必要时查阅相关代码再回答。",
                          "用对方使用的语言写一份具体、友好、可直接发布的回复。",
                      ]
                    : [
                          `Read the description and full discussion with \`gh ${item.kind === "pr" ? "pr" : "issue"} view ${item.number} -R ${item.repo} --comments\`.`,
                          "Work out the latest question or request; check the relevant code if needed.",
                          "Write a specific, friendly reply in the language the other person used, ready to post.",
                      ]),
            );
            guard = cn ? "只给草稿，不要发布，等我确认。" : "Draft only — do not post it until I confirm.";
            break;
        case "triage":
            intro = cn ? `请帮我诊断 ${header}。` : `Please triage ${header}.`;
            steps.push(
                ...(cn
                    ? [
                          `用 \`gh issue view ${item.number} -R ${item.repo} --comments\` 读取内容，用 \`gh label list -R ${item.repo}\` 查看仓库已有标签。`,
                          `用 \`gh search issues --repo ${item.repo}\` 查找可能重复或相关的 Issue / PR。`,
                          "判断类型（bug / 功能请求 / 问题咨询）、影响范围和优先级；如果是 bug，评估能否复现以及可能的代码位置。",
                          "给出：建议标签、是否重复（附链接）、建议的下一步，以及一份回复草稿。",
                      ]
                    : [
                          `Read it with \`gh issue view ${item.number} -R ${item.repo} --comments\` and list existing labels with \`gh label list -R ${item.repo}\`.`,
                          `Look for duplicates or related issues / PRs with \`gh search issues --repo ${item.repo}\`.`,
                          "Classify it (bug / feature request / question), with impact and priority; for bugs, judge reproducibility and the likely code location.",
                          "Give: suggested labels, duplicate status (with links), a recommended next step and a draft reply.",
                      ]),
            );
            guard = cn ? "不要打标签、关闭或回复，等我确认。" : "Do not label, close or reply until I confirm.";
            break;
        case "resolve":
            intro = cn ? `请处理 ${header}：修复问题或实现需求。` : `Please resolve ${header}: fix the bug or implement the request.`;
            steps.push(
                ...(cn
                    ? [
                          `用 \`gh issue view ${item.number} -R ${item.repo} --comments\` 读取内容和全部讨论，弄清期望的行为。信息不足、无法复现或不该修改时先停下，说明原因并附一份回复草稿。`,
                          `用 \`git status\` 确认工作区干净，有未提交改动先告诉我，不要丢弃；然后基于默认分支的最新代码新建分支（例如 \`fix/issue-${item.number}\`）。`,
                          "定位相关代码；如果是 bug，先复现，能写测试就先补一个会失败的测试。",
                          "完成修改，并在本地运行相关测试或检查确认通过。",
                          `总结根因、改动和测试结果，按仓库已有风格起草提交信息和 PR 标题、描述，描述里写上 \`Fixes #${item.number}\`。`,
                      ]
                    : [
                          `Read it and the full discussion with \`gh issue view ${item.number} -R ${item.repo} --comments\` and work out the expected behavior. If it lacks information, cannot be reproduced or should not be changed, stop and explain why with a draft reply.`,
                          `Check \`git status\` is clean; if there are uncommitted changes, tell me instead of discarding them. Then create a branch from the latest default branch (e.g. \`fix/issue-${item.number}\`).`,
                          "Find the relevant code; for a bug, reproduce it first and add a failing test when practical.",
                          "Make the change and run the relevant tests or checks locally to confirm.",
                          `Summarize the root cause, the change and test results, and draft a commit message plus PR title and description in the repository's style, including \`Fixes #${item.number}\`.`,
                      ]),
            );
            guard = cn
                ? "提交、推送、创建 PR 或在 Issue 下回复前先给我看，等我确认。"
                : "Show me before committing, pushing, opening a PR or replying on the issue, and wait for my confirmation.";
            break;
    }

    const numbered = [clone, ...steps].filter((step): step is string => step !== null).map((step, index) => `${index + 1}. ${step}`);
    return [intro, "", ...contextLines(input), "", ...numbered, "", guard].join("\n");
}

/** Prompt that asks the AI to set up a Vetta scheduled task running the morning digest. */
export function buildDigestSchedulePrompt(options: { hour: number; minute: number; weekdaysOnly: boolean; locale: string }): string {
    const time = `${String(options.hour).padStart(2, "0")}:${String(options.minute).padStart(2, "0")}`;
    if (zh(options.locale)) {
        return [
            `请帮我在 Vetta 里创建一个定时任务「GitHub 早报」：${options.weekdaysOnly ? "每个工作日（周一到周五）" : "每天"} ${time} 运行，在新会话中执行。`,
            "定时任务的提示词如下：",
            "",
            "> 调用 github_inbox 工具获取我的 GitHub 待办，整理成一份简短早报：先列需要我 review 的 PR，再列我自己 CI 失败或被要求修改的 PR，然后是 @我 和分配给我的 Issue，最后是等待回复超过一周的社区贡献。每条附链接，按紧急程度排序，最后给出今天建议优先处理的三件事。",
            "",
            "创建前先把任务配置给我确认。",
        ].join("\n");
    }
    return [
        `Please create a Vetta scheduled task "GitHub morning digest": run ${options.weekdaysOnly ? "every weekday (Mon–Fri)" : "every day"} at ${time} in a new session.`,
        "Use this prompt for the task:",
        "",
        "> Call the github_inbox tool to get my GitHub to-dos and write a short digest: PRs waiting for my review first, then my own PRs with failing CI or requested changes, then issues mentioning or assigned to me, then community contributions waiting over a week. Link every item, order by urgency, and end with the three things I should handle first today.",
        "",
        "Show me the task configuration before creating it.",
    ].join("\n");
}

/** Prompt that asks the AI to open a PR for the current branch of the session's folder. */
export function buildCreatePrPrompt(options: { repo: string; branch: string; locale: string }): string {
    if (zh(options.locale)) {
        return [
            `为当前分支 \`${options.branch}\` 在 ${options.repo} 创建 Pull Request：`,
            "1. 用 `git log` 和 `git diff` 对比默认分支，弄清这个分支改了什么；有未提交或未推送的改动先告诉我。",
            "2. 按仓库已有的 PR 模板或提交风格写标题和描述，说明改动、原因和测试方式。",
            "3. 把标题和描述给我确认后，再用 `gh pr create` 创建（默认先建 Draft）。",
        ].join("\n");
    }
    return [
        `Open a pull request in ${options.repo} for the current branch \`${options.branch}\`:`,
        "1. Compare it with the default branch using `git log` and `git diff`; tell me first if there are uncommitted or unpushed changes.",
        "2. Write a title and description following the repository's PR template or commit style: what changed, why, and how it was tested.",
        "3. Show me the title and description, and only after I confirm, create it with `gh pr create` (as a draft by default).",
    ].join("\n");
}

/** Prompt for the next local step on a branch: commit uncommitted work, or sync with the remote. */
export function buildBranchStepPrompt(options: {
    step: "commit-and-pr" | "pull";
    repo: string;
    branch: string;
    onDefaultBranch: boolean;
    locale: string;
}): string {
    const cn = zh(options.locale);
    if (options.step === "pull") {
        return cn
            ? `把当前分支 \`${options.branch}\` 同步到远程最新：先用 \`git status\` 确认没有未提交改动，再 \`git pull --ff-only\`。无法快进时告诉我原因，不要自行 rebase 或合并。`
            : `Bring \`${options.branch}\` up to date with its remote: check \`git status\` is clean, then run \`git pull --ff-only\`. If it cannot fast-forward, tell me why instead of rebasing or merging.`;
    }
    const lines = cn
        ? [
              `${options.repo} 的 \`${options.branch}\` 上有未提交的改动，帮我整理成一个 Pull Request：`,
              "1. 用 `git status` 和 `git diff` 看清改了什么，按用途归纳。",
              options.onDefaultBranch ? "2. 当前在默认分支上：先按改动内容起一个分支名并切过去，不要直接提交到默认分支。" : "2. 直接在当前分支上继续。",
              "3. 按仓库已有的提交风格写提交信息，再起草 PR 标题和描述。",
              "4. 把分支名、提交信息和 PR 描述给我确认后，再提交、推送并用 `gh pr create` 创建（默认 Draft）。",
          ]
        : [
              `There are uncommitted changes on \`${options.branch}\` in ${options.repo}. Help me turn them into a pull request:`,
              "1. Use `git status` and `git diff` to see what changed and summarize it.",
              options.onDefaultBranch
                  ? "2. This is the default branch: create a branch named after the change and switch to it; never commit to the default branch."
                  : "2. Keep working on the current branch.",
              "3. Write a commit message in the repository's style, then draft the PR title and description.",
              "4. Show me the branch name, commit message and PR description; only after I confirm, commit, push and run `gh pr create` (draft by default).",
          ];
    return lines.join("\n");
}
