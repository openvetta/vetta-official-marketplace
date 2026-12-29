import type { ConsoleDeck } from "../../../console-deck";

/**
 * Follow another Docker engine. The setting changes and the store is cleared in the same tick, so no
 * page can build a request from the old engine's containers and hand it to the new one; the store
 * then loads the new engine before anything is ready again. Approvals waiting for the user are
 * recorded per engine and are dropped when they no longer match.
 */
export function switchEngine(deck: ConsoleDeck, contextName: string | null): void {
  const { settings, store } = deck;
  // The new context takes effect for every read at once, so the old container list must go now.
  const apply = (): void => {
    void settings.update({ contextName });
    store.reset();
  };
  // Before the settings are read, wait for them: the change is merged with the saved ones then, and
  // the old list must stay until that moment so it is never paired with the new engine.
  if (settings.loaded.get()) apply();
  else void settings.whenLoaded().then(apply, apply);
}
