/**
 * Host popups (Dialog, DropdownMenu, Select) portal to document.body, outside
 * the plugin's `@scope ([data-vetta-plugin-root=...])` root. Spreading these
 * props on the popup's inner wrapper re-establishes the plugin's Tailwind scope.
 */
export const PLUGIN_ID = "seo-geo-observatory";
export const PLUGIN_SCOPE_PROPS = { "data-vetta-plugin-root": PLUGIN_ID } as const;
