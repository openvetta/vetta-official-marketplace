/**
 * The plugin's CSS is compiled into `@scope ([data-vetta-plugin-root=side-chat])`.
 * Host popups (DropdownMenu, Dialog) portal to `document.body`, outside that root, so our
 * Tailwind classes would stop applying there. Spread these props onto the popup content.
 */
export const PLUGIN_ID = "side-chat";
export const PLUGIN_SCOPE_PROPS = { "data-vetta-plugin-root": PLUGIN_ID } as const;
