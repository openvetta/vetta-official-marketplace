import { describe, expect, it, vi } from "vitest";
import { GhClient, GhError } from "../domain/gh-client";
import { buildHandoffPrompt, handoffKinds } from "../domain/handoff-prompts";
import { attentionItems, communityBuckets, fetchInbox } from "../domain/inbox";
import { parseChecks } from "../domain/item-detail";
import { parseGithubRemote, scanCodeRoots } from "../domain/repo-locator";
import { inboxSearches } from "../domain/github-queries";
import { WorkbenchStore } from "../domain/workbench-store";
import { writeActionArgs } from "../domain/write-actions";
import { summarizeInbox } from "../tools/github-inbox";
import { createFakeGithub, FakeStorage, issueNode, prNode, VIEWER } from "./fake-github";

describe("inbox", () => {
    it("collects what needs the viewer and explains why", async () => {
        const fake = createFakeGithub();
        fake.inbox.review = [prNode({ number: 1 })];
        fake.inbox.mine = [
            prNode({ number: 2, author: { login: VIEWER }, commits: { nodes: [{ commit: { statusCheckRollup: { state: "FAILURE" } } }] } }),
            prNode({ number: 3, author: { login: VIEWER }, reviewDecision: "APPROVED" }),
            prNode({ number: 4, author: { login: VIEWER } }),
            prNode({ number: 5, author: { login: VIEWER }, isDraft: true, reviewDecision: "CHANGES_REQUESTED" }),
        ];
        fake.inbox.mentions = [issueNode({ number: 6 }), issueNode({ number: 7, author: { login: VIEWER } })];
        const snapshot = await fetchInbox(new GhClient(fake.run), []);
        const reasons = Object.fromEntries(attentionItems(snapshot).map((entry) => [entry.item.number, entry.reasons]));
        expect(reasons).toEqual({ 1: ["review-requested"], 2: ["ci-failing"], 3: ["approved"], 6: ["mentioned"] });
    });

    it("finds outside contributions and stale items", async () => {
        const fake = createFakeGithub();
        fake.inbox.board = [
            prNode({ number: 1, authorAssociation: "FIRST_TIME_CONTRIBUTOR" }),
            issueNode({ number: 2, authorAssociation: "MEMBER", updatedAt: "2026-10-01T00:00:00Z" }),
        ];
        const snapshot = await fetchInbox(new GhClient(fake.run), ["acme"]);
        const buckets = communityBuckets(snapshot, 7, Date.parse("2026-12-01T00:00:00Z"));
        expect(buckets.contributions.map((item) => item.number)).toEqual([1]);
        expect(buckets.stale.map((item) => item.number)).toEqual([2]);
    });

    it("scopes the board by owner or repository", () => {
        expect(inboxSearches(["acme", "acme/app"]).board).toContain("user:acme repo:acme/app");
        expect(inboxSearches([]).board).toContain("involves:@me");
    });

    it("summarizes for the Agent tool, optionally by repository", async () => {
        const fake = createFakeGithub();
        fake.inbox.review = [prNode({ number: 1 }), prNode({ number: 2, repo: "acme/other" })];
        const snapshot = await fetchInbox(new GhClient(fake.run), []);
        const summary = summarizeInbox(snapshot, 7, "acme/other") as { needsMe: Array<{ ref: string; reasons: string[] }> };
        expect(summary.needsMe).toEqual([expect.objectContaining({ ref: "acme/other#2", reasons: ["review-requested"] })]);
    });
});

describe("gh client", () => {
    it("explains a missing login and a missing CLI", async () => {
        const unauth = new GhClient(async () => ({ stdout: "", stderr: "To get started with GitHub CLI, please run:  gh auth login", exitCode: 4 }));
        await expect(unauth.gh(["api", "user"])).rejects.toMatchObject({ code: "not-authenticated" });
        const missing = new GhClient(async () => {
            throw Object.assign(new Error("spawn gh ENOENT"), { code: "ENOENT" });
        });
        await expect(missing.gh(["api", "user"])).rejects.toBeInstanceOf(GhError);
        await expect(missing.gh(["api", "user"])).rejects.toMatchObject({ code: "not-installed" });
    });

    it("passes GraphQL numbers with -F and strings with -f", async () => {
        const run = vi.fn(async () => ({ stdout: '{"data":{}}', stderr: "", exitCode: 0 }));
        await new GhClient(run).graphql("query", { owner: "acme", number: 3 });
        expect(run).toHaveBeenCalledWith("gh", ["api", "graphql", "-f", "query=query", "-f", "owner=acme", "-F", "number=3"], expect.anything());
    });
});

describe("local clones", () => {
    it("parses GitHub remotes in every common form", () => {
        expect(parseGithubRemote("git@github.com:Acme/App.git")).toBe("acme/app");
        expect(parseGithubRemote("https://github.com/acme/app")).toBe("acme/app");
        expect(parseGithubRemote("ssh://git@github.com/acme/app.git")).toBe("acme/app");
        expect(parseGithubRemote("https://gitlab.com/acme/app")).toBeNull();
    });

    it("maps repositories found under code roots", async () => {
        const run = vi.fn(async (file: string, args: string[], options?: { cwd?: string }) => {
            if (file === "find") return { stdout: "/code/app/.git\n/code/lib/.git\n", stderr: "", exitCode: 0 };
            if (options?.cwd === "/code/app") return { stdout: "origin\thttps://github.com/acme/app.git (fetch)\n", stderr: "", exitCode: 0 };
            return { stdout: "", stderr: "", exitCode: 128 };
        });
        expect(await scanCodeRoots(new GhClient(run), ["/code"])).toEqual({ "acme/app": "/code/app" });
    });
});

describe("write actions", () => {
    it("maps each action to one gh command", () => {
        const pr = { kind: "pr" as const, repo: "acme/app", number: 7 };
        expect(writeActionArgs(pr, { type: "merge", method: "squash", deleteBranch: true })).toEqual(["pr", "merge", "7", "-R", "acme/app", "--squash", "--delete-branch"]);
        expect(writeActionArgs(pr, { type: "approve", body: "" })).toEqual(["pr", "review", "7", "-R", "acme/app", "--approve"]);
        expect(writeActionArgs({ ...pr, kind: "issue" }, { type: "add-labels", labels: ["bug", "p1"] })).toEqual([
            "issue",
            "edit",
            "7",
            "-R",
            "acme/app",
            "--add-label",
            "bug,p1",
        ]);
    });
});

describe("hand-off prompts", () => {
    it("offers fixes for my PRs and reviews for others'", async () => {
        const fake = createFakeGithub();
        fake.inbox.mine = [prNode({ number: 1, author: { login: VIEWER }, reviewDecision: "CHANGES_REQUESTED", commits: { nodes: [{ commit: { statusCheckRollup: { state: "FAILURE" } } }] } })];
        fake.inbox.review = [prNode({ number: 2 })];
        const snapshot = await fetchInbox(new GhClient(fake.run), []);
        expect(handoffKinds(snapshot.mine[0]!, VIEWER)).toEqual(["fix-ci", "address-review", "draft-reply"]);
        expect(handoffKinds(snapshot.review[0]!, VIEWER)).toEqual(["review", "draft-reply"]);
    });

    it("tells the AI to clone first and never to post without confirmation", async () => {
        const fake = createFakeGithub();
        fake.inbox.review = [prNode({ number: 9 })];
        const item = (await fetchInbox(new GhClient(fake.run), [])).review[0]!;
        const prompt = buildHandoffPrompt({ kind: "review", item, detail: null, inClone: false, locale: "zh-CN" });
        expect(prompt).toContain("gh repo clone acme/app");
        expect(prompt).toContain("gh pr checkout 9");
        expect(prompt).toContain("不要发表评论");
    });

    it("offers diagnose, draft and resolve for open issues, and resolves on a branch without pushing", async () => {
        const fake = createFakeGithub();
        fake.inbox.mentions = [issueNode({ number: 6 })];
        const item = (await fetchInbox(new GhClient(fake.run), [])).mentions[0]!;
        expect(handoffKinds(item, VIEWER)).toEqual(["triage", "draft-reply", "resolve"]);
        const prompt = buildHandoffPrompt({ kind: "resolve", item, detail: null, inClone: true, locale: "en" });
        expect(prompt).toContain("fix/issue-6");
        expect(prompt).toContain("Fixes #6");
        expect(prompt).toContain("Show me before committing, pushing, opening a PR");
    });

    it("lists failing checks", () => {
        const checks = parseChecks({
            contexts: {
                nodes: [
                    { __typename: "CheckRun", name: "lint", status: "COMPLETED", conclusion: "SUCCESS" },
                    { __typename: "CheckRun", name: "test", status: "IN_PROGRESS", conclusion: null },
                    { __typename: "StatusContext", context: "Vercel", state: "FAILURE", targetUrl: "https://v" },
                ],
            },
        });
        expect(checks.map((check) => [check.name, check.outcome])).toEqual([
            ["lint", "success"],
            ["test", "pending"],
            ["Vercel", "failure"],
        ]);
    });
});

describe("store", () => {
    it("notifies only about items that are new since the previous refresh", async () => {
        const fake = createFakeGithub();
        fake.inbox.review = [prNode({ number: 1 })];
        const onNewAttention = vi.fn();
        const onAttentionCount = vi.fn();
        const store = new WorkbenchStore(new GhClient(fake.run), new FakeStorage(), { onNewAttention, onAttentionCount });
        await store.refresh();
        expect(onNewAttention).not.toHaveBeenCalled();
        fake.inbox.review = [prNode({ number: 1 }), prNode({ number: 2 })];
        await store.refresh();
        expect(onNewAttention).toHaveBeenCalledWith([expect.objectContaining({ item: expect.objectContaining({ number: 2 }) })]);
        expect(onAttentionCount).toHaveBeenLastCalledWith(2);
    });

    it("reports a missing login as a connection state, not an error toast", async () => {
        const fake = createFakeGithub();
        fake.fail = { stderr: "You are not logged into any GitHub hosts. Run gh auth login to authenticate." };
        const onError = vi.fn();
        const store = new WorkbenchStore(new GhClient(fake.run), new FakeStorage(), { onError });
        expect(await store.refresh()).toBeNull();
        expect(store.getState().connection.kind).toBe("not-authenticated");
        expect(onError).not.toHaveBeenCalled();
    });

    it("persists settings and the last snapshot", async () => {
        const fake = createFakeGithub();
        const storage = new FakeStorage();
        const store = new WorkbenchStore(new GhClient(fake.run), storage);
        await store.updateSettings({ scopes: ["acme"], pollMinutes: 0 });
        await store.refresh();
        const reopened = new WorkbenchStore(new GhClient(fake.run), storage);
        await reopened.load();
        expect(reopened.getState().settings.scopes).toEqual(["acme"]);
        expect(reopened.getState().snapshot?.viewer).toBe(VIEWER);
    });
});

describe("store resilience", () => {
    it("starts with defaults when saved data cannot be read", async () => {
        const fake = createFakeGithub();
        const broken = {
            readFile: async () => {
                throw new Error("Plugin permission denied: storage.read");
            },
            writeFile: async () => {
                throw new Error("Plugin permission denied: storage.write");
            },
        };
        const onError = vi.fn();
        const store = new WorkbenchStore(new GhClient(fake.run), broken, { onError });
        await store.load();
        expect(store.getState().loaded).toBe(true);
        expect((await store.refresh())?.viewer).toBe(VIEWER);
        expect(onError).toHaveBeenCalled();
    });

    it("explains a blocked state instead of calling GitHub", async () => {
        const fake = createFakeGithub();
        const store = new WorkbenchStore(new GhClient(fake.run), new FakeStorage());
        store.block("needs permission");
        expect(await store.refresh()).toBeNull();
        expect(store.getState().connection).toEqual({ kind: "error", message: "needs permission" });
        expect(fake.calls).toHaveLength(0);
    });
});

describe("host command switch", () => {
    it("maps a command the user switched off to its own connection state", async () => {
        const gh = new GhClient(async () => {
            throw new Error("Plugin gh-workbench command disabled by user: gh");
        });
        const store = new WorkbenchStore(gh, new FakeStorage());
        await store.refresh();
        expect(store.getState().connection.kind).toBe("command-disabled");
    });
});

describe("local branch", () => {
    it("parses porcelain v2 status and picks the next step", async () => {
        const { parseStatusV2, suggestForBranch } = await import("../domain/local-branch");
        const status = parseStatusV2("# branch.oid x\n# branch.head feat/x\n# branch.upstream origin/feat/x\n# branch.ab +3 -0\n")!;
        expect(status).toEqual({ name: "feat/x", upstream: "origin/feat/x", ahead: 3, behind: 0, changed: 0 });
        expect(suggestForBranch({ ...status, lastCommit: null }, "main")).toBe("create-pr");
        expect(suggestForBranch({ ...status, upstream: null, ahead: null, behind: null, lastCommit: null }, "main")).toBe("push-and-pr");
        expect(suggestForBranch({ ...status, behind: 2, lastCommit: null }, "main")).toBe("pull");
        expect(parseStatusV2("# branch.head (detached)\n")).toBeNull();
    });
});

describe("windows", () => {
    it("checks folders with git and never runs find", async () => {
        const fake = createFakeGithub();
        fake.directories.add("C:/code");
        const gh = new GhClient(fake.run, true);
        expect(await gh.directoryExists("C:/code")).toBe(true);
        expect(await gh.directoryExists("C:/missing")).toBe(false);
        expect(gh.canScan).toBe(false);
        expect(await gh.findGitDirs("C:/code")).toEqual([]);
        expect(fake.calls.some((call) => call.file === "find")).toBe(false);
    });

    it("says so when git itself cannot run, instead of claiming the folder is missing", async () => {
        const gh = new GhClient(async () => {
            throw Object.assign(new Error("spawn git ENOENT"), { code: "ENOENT" });
        }, true);
        await expect(gh.directoryExists("C:/code")).rejects.toThrow(/Git/);
    });

    it("keeps spaces in folder paths and joins Windows-style parents", async () => {
        const { parsePathList } = await import("../domain/workbench-settings");
        const { cloneTarget } = await import("../domain/repo-locator");
        expect(parsePathList("C:\\Users\\John Doe\\code\n/Users/me/My Code")).toEqual(["C:\\Users\\John Doe\\code", "/Users/me/My Code"]);
        expect(cloneTarget("C:\\code\\", "bent/transok")).toBe("C:\\code/transok");
    });
});

describe("repository browsing", () => {
    it("turns filters into one GitHub search", async () => {
        const { DEFAULT_REPO_FILTER, repoSearchQuery } = await import("../domain/repo-search");
        expect(repoSearchQuery("acme/app", DEFAULT_REPO_FILTER)).toBe("repo:acme/app is:open sort:updated-desc");
        expect(
            repoSearchQuery("acme/app", { ...DEFAULT_REPO_FILTER, state: "all", kind: "issue", label: "good first issue", assignee: "none", mine: true, sort: "comments", text: " author:bob crash " }),
        ).toBe('repo:acme/app is:issue label:"good first issue" no:assignee author:@me sort:comments-desc author:bob crash');
    });

    it("counts open, closed and all per kind", async () => {
        const { stateCounts } = await import("../domain/repo-search");
        const stats = { openIssues: 3, closedIssues: 10, openPullRequests: 2, mergedPullRequests: 20, closedPullRequests: 5 };
        expect(stateCounts(stats, "all")).toEqual({ open: 5, closed: 35, all: 40 });
        expect(stateCounts(stats, "pr")).toEqual({ open: 2, closed: 25, all: 27 });
    });

    it("reads closed, merged and not-planned items", async () => {
        const { toWorkItem } = await import("../domain/github-types");
        expect(toWorkItem(prNode({ number: 1, state: "MERGED", closedAt: "2026-11-02T00:00:00Z" }))).toMatchObject({ state: "merged", closedAt: "2026-11-02T00:00:00Z" });
        expect(toWorkItem(issueNode({ number: 2, state: "CLOSED", stateReason: "NOT_PLANNED" }))).toMatchObject({ state: "closed", closeReason: "not-planned" });
        // Data cached by 0.1.0 has no state at all.
        const legacy = issueNode({ number: 3 });
        delete legacy.state;
        expect(toWorkItem(legacy)).toMatchObject({ state: "open", closeReason: null });
    });

    it("accepts owner/name or a GitHub link", async () => {
        const { parseRepoInput } = await import("../domain/repo-input");
        expect(parseRepoInput("openvetta/open-vetta")).toBe("openvetta/open-vetta");
        expect(parseRepoInput("https://github.com/openvetta/open-vetta/issues")).toBe("openvetta/open-vetta");
        expect(parseRepoInput("git@github.com:openvetta/open-vetta.git")).toBe("openvetta/open-vetta");
        expect(parseRepoInput("open vetta")).toBeNull();
    });

    it("explains failures in a few kinds", async () => {
        const { describeFailure } = await import("../domain/failure");
        expect(describeFailure(new GhError("failed", "API rate limit exceeded for user")).kind).toBe("rate-limit");
        expect(describeFailure(new GhError("failed", "dial tcp: lookup api.github.com: no such host")).kind).toBe("offline");
        expect(describeFailure(new GhError("failed", "Could not resolve to a Repository with the name 'a/b'.")).kind).toBe("not-found");
        expect(describeFailure(new GhError("command-disabled", "off")).kind).toBe("disabled");
        expect(describeFailure(new Error("weird")).kind).toBe("unknown");
    });

    it("reopens with one gh command and only offers replies for finished items", async () => {
        const { toWorkItem } = await import("../domain/github-types");
        expect(writeActionArgs({ kind: "issue", repo: "acme/app", number: 7 }, { type: "reopen" })).toEqual(["issue", "reopen", "7", "-R", "acme/app"]);
        const closed = toWorkItem(issueNode({ number: 7, state: "CLOSED" }));
        expect(closed && handoffKinds(closed, VIEWER)).toEqual(["draft-reply"]);
    });

    it("keeps old cached snapshots readable", async () => {
        const storage = new FakeStorage();
        const legacy = { ...issueNode({ number: 9 }), kind: "issue", key: "acme/app#9", repo: "acme/app" } as Record<string, unknown>;
        delete legacy.state;
        storage.files.set("snapshot.json", JSON.stringify({ viewer: VIEWER, fetchedAt: 1, review: [], mine: [], mentions: [], assigned: [legacy], board: [] }));
        const store = new WorkbenchStore(new GhClient(createFakeGithub().run), storage);
        await store.load();
        expect(store.getState().snapshot?.assigned[0]?.state).toBe("open");
    });

    it("remembers recently browsed repositories, newest first, without duplicates", async () => {
        const store = new WorkbenchStore(new GhClient(createFakeGithub().run), new FakeStorage());
        await store.rememberRepo("acme/app");
        await store.rememberRepo("acme/web");
        await store.rememberRepo("ACME/app");
        expect(store.getState().settings.recentRepos).toEqual(["ACME/app", "acme/web"]);
    });
});
