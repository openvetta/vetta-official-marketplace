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
                if (query.includes("query RepoItems")) {
                    return ok(
                        JSON.stringify({
                            data: {
                                repository: {
                                    description: "A test repository",
                                    url: "https://github.com/acme/app",
                                    stargazerCount: 1234,
                                    forkCount: 56,
                                    watchers: { totalCount: 7 },
                                    openIssues: { totalCount: 3 },
                                    openPullRequests: { totalCount: 2 },
                                    discussions: { totalCount: 0 },
                                    defaultBranchRef: { name: "main" },
                                    primaryLanguage: { name: "TypeScript", color: "#3178c6" },
                                    licenseInfo: { spdxId: "MIT", name: "MIT License" },
                                    latestRelease: { tagName: "v1.2.0", publishedAt: "2026-11-20T00:00:00Z", url: "https://github.com/acme/app/releases/tag/v1.2.0" },
                                    pushedAt: "2026-11-30T00:00:00Z",
                                    isPrivate: false,
                                    isFork: false,
                                    viewerHasStarred: true,
                                },
                                search: { issueCount: fake.inbox.board.length, nodes: fake.inbox.board },
                            },
                        }),
                    );
                }
                if (query.includes("query Detail")) {
                    const number = Number(args.find((arg) => arg.startsWith("number="))?.slice(7));
                    const all = Object.values(fake.inbox).flat();
                    const node = all.find((entry) => entry.number === number) ?? {};
                    return ok(
                        JSON.stringify({
                            data: {
                                repository: {
                                    viewerPermission: "ADMIN",
                                    issueOrPullRequest: {
                                        ...node,
                                        body: fake.detailBody,
                                        state: "OPEN",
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
