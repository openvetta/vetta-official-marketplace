import { cn } from "@vetta-org/ui";
import { lazy, Suspense, type ReactElement } from "react";

// The Markdown stack (parser, HTML sanitizer) is most of the plugin's size; load it on first use
// so activating the plugin at Vetta start-up stays light.
const MarkdownRenderer = lazy(() => import("./markdown-renderer"));

/** GitHub-flavoured Markdown; shows the plain text until the renderer has loaded. */
export function MarkdownBody(props: { source: string; onOpenLink: (url: string) => void; className?: string }): ReactElement {
    return (
        <Suspense
            fallback={<p className={cn("m-0 text-[13px] leading-relaxed break-words whitespace-pre-wrap text-muted-foreground", props.className)}>{props.source}</p>}
        >
            <MarkdownRenderer {...props} />
        </Suspense>
    );
}
