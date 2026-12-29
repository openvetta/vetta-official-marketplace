import { PLUGIN_ID } from "../../constants";

/**
 * Vetta's popups and dialogs render in `document.body`, outside this plugin's CSS scope. Put these
 * props on a wrapper inside them; classes apply to what is in the wrapper, not to the wrapper itself.
 */
export const PLUGIN_SCOPE_PROPS = { "data-vetta-plugin-root": PLUGIN_ID } as const;
