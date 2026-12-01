import { useEffect, useSyncExternalStore } from "react";
import type { ProbeResult, RepoProbeCache } from "../services/repo-probe-cache";

/** Pure read of the probe cache plus a deferred probe; `undefined` = not known yet. */
export function useRepoProbe(cache: RepoProbeCache, cwd: string | null): ProbeResult | undefined {
    useSyncExternalStore(cache.subscribe, cache.getVersion, cache.getVersion);
    useEffect(() => {
        if (cwd) cache.probe(cwd);
    }, [cache, cwd]);
    return cwd ? cache.peek(cwd) : false;
}
