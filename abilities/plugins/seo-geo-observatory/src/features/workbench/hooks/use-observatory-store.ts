import { useEffect, useSyncExternalStore } from "react";
import type { PluginFsGrant } from "@vetta-org/plugin-sdk";
import type { ObservatoryStore } from "../../../domain/observatory-store";
import type { BrandProfile, ObservatoryPersistedState, SiteProfile } from "../../../domain/observatory-types";

export function useObservatoryStore(store: ObservatoryStore): {
  state: ObservatoryPersistedState;
  loaded: boolean;
  activeSite: SiteProfile | null;
  activeBrand: BrandProfile | null;
  grants: readonly PluginFsGrant[];
} {
  const state = useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getState(),
    () => store.getState(),
  );
  const grants = useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getGrants(),
    () => store.getGrants(),
  );

  useEffect(() => {
    void store.ensureLoaded();
  }, [store]);

  const activeSite = store.getActiveSite();
  const activeBrand = store.getActiveBrand();

  return {
    state,
    loaded: store.isLoaded(),
    activeSite,
    activeBrand,
    grants,
  };
}
