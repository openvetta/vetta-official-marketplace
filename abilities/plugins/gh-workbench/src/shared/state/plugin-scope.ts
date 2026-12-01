/**
 * The plugin's CSS is compiled into `@scope ([data-vetta-plugin-root=gh-workbench])`.
 * Host popups (Dialog, DropdownMenu, Select) portal to `document.body`, outside that root, so
 * our Tailwind classes would silently stop applying there. Spreading these props onto the
 * popup's content element makes it a scoping root of its own.
 */
export const PLUGIN_ID = "gh-workbench";
export const PLUGIN_SCOPE_PROPS = { "data-vetta-plugin-root": PLUGIN_ID } as const;
