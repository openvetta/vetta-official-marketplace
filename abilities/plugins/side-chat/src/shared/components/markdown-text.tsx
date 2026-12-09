import { Markdown } from "@vetta-org/theme-ui/plugin-ui";
import type { ReactElement } from "react";

/**
 * Model replies rendered by the host's own Markdown renderer, the same one the chat area uses:
 * code highlighting, math, Mermaid, file badges and link handling all follow the host.
 */
export function MarkdownText({ source, streaming, className }: { source: string; streaming: boolean; className?: string }): ReactElement {
	return <Markdown text={source} isStreamingTail={streaming} className={className} />;
}
