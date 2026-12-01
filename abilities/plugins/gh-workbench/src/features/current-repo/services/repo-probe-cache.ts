import type { GhClient } from "../../../domain/gh-client";
import { repoAtPath } from "../../../domain/repo-locator";

/** `owner/name` of the clone at a folder, or `false` when the folder is not a GitHub checkout. */
export type ProbeResult = string | false;

/**
 * Remembers which folders are GitHub clones so the activity tab's `useMeta` can stay a pure
 * read during render; the probe itself runs outside render and notifies subscribers.
 */
export class RepoProbeCache {
    private readonly results = new Map<string, ProbeResult>();
    private readonly running = new Set<string>();
    private readonly listeners = new Set<() => void>();
    private version = 0;

    constructor(
        private readonly gh: GhClient,
        private readonly onFound?: (repo: string, cwd: string) => void,
    ) {}

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    getVersion = (): number => this.version;

    /** The cached answer, or `undefined` while unknown. */
    peek(cwd: string): ProbeResult | undefined {
        return this.results.get(cwd);
    }

    probe(cwd: string): void {
        if (this.results.has(cwd) || this.running.has(cwd)) return;
        this.running.add(cwd);
        void repoAtPath(this.gh, cwd)
            .then((repo) => {
                this.results.set(cwd, repo ?? false);
                if (repo) this.onFound?.(repo, cwd);
            })
            .catch(() => this.results.set(cwd, false))
            .finally(() => {
                this.running.delete(cwd);
                this.version += 1;
                for (const listener of this.listeners) listener();
            });
    }

    /** Forgets a folder so the next read probes again (e.g. after `git init` or adding a remote). */
    invalidate(cwd: string): void {
        this.results.delete(cwd);
        this.version += 1;
        for (const listener of this.listeners) listener();
    }
}
