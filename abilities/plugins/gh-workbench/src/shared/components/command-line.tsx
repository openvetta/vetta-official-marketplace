import type { ReactElement } from "react";

/** A terminal command the user is asked to run, selectable in one click. */
export function CommandLine({ command }: { command: string }): ReactElement {
    return <code className="block rounded-lg bg-muted px-3 py-2 font-mono text-xs select-all">{command}</code>;
}
