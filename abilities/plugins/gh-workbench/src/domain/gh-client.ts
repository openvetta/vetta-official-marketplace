import { IS_WINDOWS } from "../shared/state/platform";

/** The slice of `ctx.command.run` the workbench needs; tests pass a fake. */
export type CommandRunner = (
    file: string,
    args: string[],
    options?: { cwd?: string; timeoutMs?: number },
) => Promise<{ stdout: string; stderr: string; exitCode: number | null }>;

export type GhErrorCode = "not-installed" | "not-authenticated" | "command-disabled" | "failed";

/** A gh / git failure the UI can explain: missing CLI, missing login, or a command error with its stderr. */
export class GhError extends Error {
    constructor(
        readonly code: GhErrorCode,
        message: string,
        readonly stderr = "",
    ) {
        super(message);
        this.name = "GhError";
    }
}

const TIMEOUT_MS = 60_000;

function isMissingBinary(error: unknown): boolean {
    const text = error instanceof Error ? `${error.message} ${(error as { code?: string }).code ?? ""}` : String(error);
    return /ENOENT|not found|no such file/i.test(text);
}

/** The host refuses commands the user switched off in the plugin's settings. */
function isCommandDisabled(error: unknown): boolean {
    return /command disabled|disabled by user|permission denied: agent\.command\.run/i.test(error instanceof Error ? error.message : String(error));
}

function looksUnauthenticated(stderr: string): boolean {
    return /gh auth login|not logged in|authentication required|HTTP 401|Bad credentials/i.test(stderr);
}

/** Runs the GitHub CLI with the user's own login; the plugin never stores a token. */
export class GhClient {
    constructor(
        private readonly run: CommandRunner,
        private readonly windows = IS_WINDOWS,
    ) {}

    async gh(args: string[], options: { cwd?: string; timeoutMs?: number } = {}): Promise<string> {
        let result: Awaited<ReturnType<CommandRunner>>;
        try {
            result = await this.run("gh", args, { cwd: options.cwd, timeoutMs: options.timeoutMs ?? TIMEOUT_MS });
        } catch (error) {
            if (isCommandDisabled(error)) throw new GhError("command-disabled", "Running gh is turned off for this plugin");
            if (isMissingBinary(error)) throw new GhError("not-installed", "GitHub CLI (gh) is not installed");
            throw error;
        }
        if (result.exitCode === 0) return result.stdout;
        const stderr = result.stderr.trim();
        if (looksUnauthenticated(stderr)) throw new GhError("not-authenticated", "GitHub CLI is not logged in", stderr);
        throw new GhError("failed", stderr || `gh exited with code ${String(result.exitCode)}`, stderr);
    }

    /** `gh api graphql` with string / integer variables; returns the parsed `data` object. */
    async graphql<T>(query: string, variables: Record<string, string | number> = {}): Promise<T> {
        const args = ["api", "graphql", "-f", `query=${query}`];
        for (const [name, value] of Object.entries(variables)) {
            args.push(typeof value === "number" ? "-F" : "-f", `${name}=${String(value)}`);
        }
        const stdout = await this.gh(args);
        const parsed = JSON.parse(stdout) as { data?: T; errors?: Array<{ message: string }> };
        if (parsed.errors?.length) throw new GhError("failed", parsed.errors.map((error) => error.message).join("; "));
        if (!parsed.data) throw new GhError("failed", "GitHub returned no data");
        return parsed.data;
    }

    /** `gh repo clone owner/name target`. The host caps commands at about two minutes. */
    async cloneRepo(repo: string, target: string): Promise<void> {
        await this.gh(["repo", "clone", repo, target], { timeoutMs: 120_000 });
    }

    async viewerLogin(): Promise<string> {
        return (await this.gh(["api", "user", "--jq", ".login"])).trim();
    }

    /** Runs git; resolves stdout or `null` when git exits non-zero (e.g. not a repository). */
    async git(args: string[], cwd: string): Promise<string | null> {
        try {
            const result = await this.run("git", args, { cwd, timeoutMs: 15_000 });
            return result.exitCode === 0 ? result.stdout.trim() : null;
        } catch {
            return null;
        }
    }

    /**
     * Whether `path` is an existing directory, on every platform: the host starts commands with
     * `cwd` set, and that fails when the folder does not exist. Running `git --version` there and
     * once without a `cwd` tells a missing folder apart from a missing Git.
     */
    async directoryExists(path: string): Promise<boolean> {
        const version = async (cwd?: string) => {
            try {
                return (await this.run("git", ["--version"], { cwd, timeoutMs: 10_000 })).exitCode === 0;
            } catch {
                return false;
            }
        };
        if (await version(path)) return true;
        if (!(await version())) throw new GhError("failed", "Git is not installed or cannot run");
        return false;
    }

    /** Whether code folders can be scanned for clones (needs POSIX `find`; not on Windows). */
    get canScan(): boolean {
        return !this.windows;
    }

    /** Lists `.git` directories under a code root, at most a few levels deep. Empty on Windows. */
    async findGitDirs(root: string): Promise<string[]> {
        if (this.windows) return [];
        try {
            const result = await this.run(
                "find",
                [root, "-maxdepth", "4", "-type", "d", "(", "-name", "node_modules", "-prune", ")", "-o", "-type", "d", "-name", ".git", "-print", "-prune"],
                { timeoutMs: 30_000 },
            );
            return result.stdout
                .split("\n")
                .map((line) => line.trim())
                .filter((line) => line.endsWith("/.git"))
                .map((line) => line.slice(0, -"/.git".length));
        } catch {
            return [];
        }
    }
}
