import { cjk } from "@streamdown/cjk";
import { code } from "@streamdown/code";
import { cn } from "@vetta-org/ui";
import type { ReactElement } from "react";
import { Streamdown, type Components } from "streamdown";

const LIST_STYLE = { listStylePosition: "outside", paddingInlineStart: "1.25rem" } as const;

/**
 * Model replies rendered with Streamdown: streaming-safe Markdown with highlighted code.
 * Temporary until the host exposes its own message renderer to plugins. Links open in the
 * browser; download and fullscreen controls are off because they portal outside the panel.
 */
export function MarkdownText({
	source,
	streaming,
	onOpenLink,
	className,
}: {
	source: string;
	streaming: boolean;
	onOpenLink: (url: string) => void;
	className?: string;
}): ReactElement {
	const components: Components = {
		// Streamdown draws markers inside the text box, and the host's list reset overrides a
		// padding utility, so the indent is set inline.
		ul: ({ children, className: listClass, node: _node, ...props }) => (
			<ul {...props} data-streamdown="unordered-list" className={cn("my-2 list-disc whitespace-normal", listClass)} style={LIST_STYLE}>
				{children}
			</ul>
		),
		ol: ({ children, className: listClass, node: _node, ...props }) => (
			<ol {...props} data-streamdown="ordered-list" className={cn("my-2 list-decimal whitespace-normal", listClass)} style={LIST_STYLE}>
				{children}
			</ol>
		),
		a: ({ href, children }) => (
			<a
				href={href}
				className="font-medium text-primary underline decoration-primary/30 underline-offset-2 transition-colors hover:decoration-primary"
				onClick={(event) => {
					event.preventDefault();
					if (href && /^https?:/i.test(href)) onOpenLink(href);
				}}
			>
				{children}
			</a>
		),
	};
	return (
		<Streamdown
			mode={streaming ? "streaming" : "static"}
			isAnimating={streaming}
			animated
			caret={streaming ? "block" : undefined}
			plugins={{ code, cjk }}
			lineNumbers={false}
			components={components}
			controls={{ code: { copy: true, download: false }, table: { copy: true, download: false, fullscreen: false }, mermaid: false }}
			className={cn(
				"min-w-0 text-[13px] leading-relaxed break-words text-foreground",
				"[&_li]:marker:text-muted-foreground",
				className,
			)}
		>
			{source}
		</Streamdown>
	);
}
