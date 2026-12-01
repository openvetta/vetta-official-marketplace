import type { CommandRunner } from "../domain/gh-client";

export const VIEWER = "octo";

type Node = Record<string, unknown>;

export function prNode(overrides: Partial<Node> & { number: number; repo?: string }): Node {
    const { repo = "acme/app", number, ...rest } = overrides;
    return {
        __typename: "PullRequest",
        number,
        title: `PR ${number}`,
        url: `https://github.com/${repo}/pull/${number}`,
        isDraft: false,
        state: "OPEN",
        closedAt: null,
        createdAt: "2026-11-01T00:00:00Z",
        updatedAt: "2026-11-30T00:00:00Z",
        authorAssociation: "MEMBER",
        author: { login: "alice", avatarUrl: "" },
        repository: { nameWithOwner: repo },
        labels: { nodes: [] },
        comments: { totalCount: 0 },
        reviewDecision: null,
        additions: 10,
        deletions: 2,
        changedFiles: 1,
        headRefName: `feature-${number}`,
        baseRefName: "main",
        commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] },
        ...rest,
    };
}

export function issueNode(overrides: Partial<Node> & { number: number; repo?: string }): Node {
    const { repo = "acme/app", number, ...rest } = overrides;
    return {
        __typename: "Issue",
        number,
        title: `Issue ${number}`,
        url: `https://github.com/${repo}/issues/${number}`,
        state: "OPEN",
        stateReason: null,
        closedAt: null,
        createdAt: "2026-11-01T00:00:00Z",
        updatedAt: "2026-11-30T00:00:00Z",
        authorAssociation: "NONE",
        author: { login: "bob", avatarUrl: "" },
        repository: { nameWithOwner: repo },
        labels: { nodes: [] },
        comments: { totalCount: 0 },
        ...rest,
    };
}

export interface FakeGithub {
    run: CommandRunner;
    calls: Array<{ file: string; args: string[]; cwd?: string }>;
    inbox: { review: Node[]; mine: Node[]; mentions: Node[]; assigned: Node[]; board: Node[] };
    /** Local folders: path → origin repo. */
    clones: Record<string, string>;
    directories: Set<string>;
    fail?: { stderr: string };
    detailBody: string;
    /** `git status --porcelain=v2 --branch` output for every clone. */
    gitStatus: string;
    /** Every issue / PR of the browsed repositories; repository searches filter and page these. */
    repoItems: Node[];
    /** Makes repository searches (not the overview) fail with this stderr. */
    searchFail?: string;
    /** Repositories that do not exist. */
    missingRepos: Set<string>;
    /** The `q` of every repository search, in order. */
    searches: string[];
}

/** Applies the qualifiers the plugin sends to the fake's repository items. */
function matches(node: Node, query: string): boolean {
    const repo = (node.repository as { nameWithOwner: string }).nameWithOwner;
    const labels = ((node.labels as { nodes: Array<{ name: string }> }).nodes ?? []).map((label) => label.name);
    const tokens = query.match(/(?:[^\s"]+:"[^"]*"|[^\s"]+)+/g) ?? [];
    const words: string[] = [];
    for (const token of tokens) {
        const [key, ...rest] = token.split(":");
        const value = rest.join(":").replace(/^"|"$/g, "");
        if (key === "repo" && value.toLowerCase() !== repo.toLowerCase()) return false;
        else if (key === "is" && value === "open" && node.state !== "OPEN") return false;
        else if (key === "is" && value === "closed" && node.state === "OPEN") return false;
        else if (key === "is" && value === "pr" && node.__typename !== "PullRequest") return false;
        else if (key === "is" && value === "issue" && node.__typename !== "Issue") return false;
        else if (key === "label" && !labels.includes(value)) return false;
        else if (!rest.length) words.push(token.toLowerCase());
    }
    return words.every((word) => String(node.title).toLowerCase().includes(word));
}

/** A scripted `gh` / `git` / `find` that answers the plugin's queries from in-memory data. */
export function createFakeGithub(): FakeGithub {
    const fake: FakeGithub = {
        calls: [],
        inbox: { review: [], mine: [], mentions: [], assigned: [], board: [] },
        clones: {},
        directories: new Set(),
        detailBody: "Body text",
        gitStatus: "# branch.oid abc\n# branch.head main\n# branch.upstream origin/main\n# branch.ab +0 -0\n",
        repoItems: [],
        missingRepos: new Set(),
        searches: [],
        run: async (file, args, options) => {
            fake.calls.push({ file, args, cwd: options?.cwd });
            const ok = (stdout: string) => ({ stdout, stderr: "", exitCode: 0 });
            if (file === "git" && args[0] === "--version") {
                // Like the host: a command cannot start in a folder that does not exist.
                const cwd = options?.cwd;
                if (cwd && !fake.directories.has(cwd) && !fake.clones[cwd]) throw Object.assign(new Error("spawn git ENOENT"), { code: "ENOENT" });
                return ok("git version 2.47.0\n");
            }
            if (file === "git") {
                const origin = options?.cwd ? fake.clones[options.cwd] : undefined;
                if (args[0] === "remote") return origin ? ok(`origin\tgit@github.com:${origin}.git (fetch)\n`) : { stdout: "", stderr: "not a git repo", exitCode: 128 };
                if (args[0] === "branch") return ok("main\n");
                if (args[0] === "status") return ok(fake.gitStatus);
                if (args[0] === "log") return ok("Add offline cache\x1f2026-11-30T00:00:00Z\n");
                return ok("");
            }
            if (file === "find") {
                const path = args[0] ?? "";
                if (args.includes(".git")) {
                    const found = Object.keys(fake.clones).filter((clone) => clone.startsWith(`${path}/`));
                    return ok(found.map((clone) => `${clone}/.git`).join("\n"));
                }
                return fake.directories.has(path) || fake.clones[path] ? ok(`${path}\n`) : { stdout: "", stderr: "", exitCode: 1 };
            }
            if (fake.fail) return { stdout: "", stderr: fake.fail.stderr, exitCode: 1 };
            if (args[0] === "repo" && args[1] === "clone") {
                fake.clones[args[3] ?? ""] = args[2] ?? "";
                return ok("");
            }
            if (args[0] === "api" && args[1] === "graphql") {
                const query = args.find((arg) => arg.startsWith("query=")) ?? "";
                if (query.includes("query Inbox")) {
                    const search = (nodes: Node[]) => ({ issueCount: nodes.length, nodes });
                    return ok(
                        JSON.stringify({
                            data: {
                                viewer: { login: VIEWER },
                                review: search(fake.inbox.review),
                                mine: search(fake.inbox.mine),
                                mentions: search(fake.inbox.mentions),
                                assigned: search(fake.inbox.assigned),
                                board: search(fake.inbox.board),
                            },
                        }),
                    );
                }
                const variable = (name: string) => args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1);
                if (query.includes("query RepoOverview")) {
                    const repo = `${variable("owner")}/${variable("name")}`;
                    if (fake.missingRepos.has(repo)) {
                        return { stdout: "", stderr: `GraphQL: Could not resolve to a Repository with the name '${repo}'. (repository)`, exitCode: 1 };
                    }
                    const head = variable("head");
                    const own = fake.repoItems.filter((node) => (node.repository as { nameWithOwner: string }).nameWithOwner === repo);
                    const count = (test: (node: Node) => boolean) => ({ totalCount: own.filter(test).length });
                    const isPr = (node: Node) => node.__typename === "PullRequest";
                    return ok(
                        JSON.stringify({
                            data: {
                                repository: {
                                    description: "A test repository",
                                    url: `https://github.com/${repo}`,
                                    stargazerCount: 1234,
                                    forkCount: 56,
                                    watchers: { totalCount: 7 },
                                    openIssues: count((node) => !isPr(node) && node.state === "OPEN"),
                                    closedIssues: count((node) => !isPr(node) && node.state === "CLOSED"),
                                    openPullRequests: count((node) => isPr(node) && node.state === "OPEN"),
                                    mergedPullRequests: count((node) => isPr(node) && node.state === "MERGED"),
                                    closedPullRequests: count((node) => isPr(node) && node.state === "CLOSED"),
                                    discussions: { totalCount: 0 },
                                    defaultBranchRef: { name: "main" },
                                    primaryLanguage: { name: "TypeScript", color: "#3178c6" },
                                    licenseInfo: { spdxId: "MIT", name: "MIT License" },
                                    latestRelease: { tagName: "v1.2.0", publishedAt: "2026-11-20T00:00:00Z", url: `https://github.com/${repo}/releases/tag/v1.2.0` },
                                    pushedAt: "2026-11-30T00:00:00Z",
                                    isPrivate: false,
                                    isFork: false,
                                    viewerHasStarred: true,
                                    labels: { nodes: [{ name: "bug", color: "d73a4a" }, { name: "good first issue", color: "7057ff" }] },
                                    branchPr: { nodes: own.filter((node) => isPr(node) && node.state === "OPEN" && head && node.headRefName === head).slice(0, 1) },
                                },
                            },
                        }),
                    );
                }
                if (query.includes("query RepoSearch")) {
                    const q = variable("q") ?? "";
                    fake.searches.push(q);
                    if (fake.searchFail) return { stdout: "", stderr: fake.searchFail, exitCode: 1 };
                    const first = Number(variable("first") ?? 25);
                    const start = Number(variable("after") ?? 0);
                    const hits = fake.repoItems.filter((node) => matches(node, q));
                    const page = hits.slice(start, start + first);
                    const end = start + page.length;
                    return ok(
                        JSON.stringify({
                            data: { search: { issueCount: hits.length, pageInfo: { hasNextPage: end < hits.length, endCursor: String(end) }, nodes: page } },
                        }),
                    );
                }
                if (query.includes("query Detail")) {
                    const number = Number(args.find((arg) => arg.startsWith("number="))?.slice(7));
                    const all = [...Object.values(fake.inbox).flat(), ...fake.repoItems];
                    const node = all.find((entry) => entry.number === number) ?? {};
                    return ok(
                        JSON.stringify({
                            data: {
                                repository: {
                                    viewerPermission: "ADMIN",
                                    issueOrPullRequest: {
                                        ...node,
                                        body: fake.detailBody,
                                        state: node.state ?? "OPEN",
                                        mergeable: "MERGEABLE",
                                        files: { totalCount: 1, nodes: [{ path: "src/a.ts", additions: 10, deletions: 2 }] },
                                        latestReviews: { nodes: [] },
                                        comments: { totalCount: 0, nodes: [] },
                                        commits: {
                                            nodes: [
                                                {
                                                    commit: {
                                                        statusCheckRollup: {
                                                            state: "FAILURE",
                                                            contexts: { nodes: [{ __typename: "CheckRun", name: "test", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "https://ci" }] },
                                                        },
                                                    },
                                                },
                                            ],
                                        },
                                    },
                                },
                            },
                        }),
                    );
                }
            }
            return ok("");
        },
    };
    return fake;
}

/** In-memory `ctx.storage`. */
export class FakeStorage {
    readonly files = new Map<string, string>();
    async readFile(path: string): Promise<string | null> {
        return this.files.get(path) ?? null;
    }
    async writeFile(path: string, data: string): Promise<void> {
        this.files.set(path, data);
    }
}
