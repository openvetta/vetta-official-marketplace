import { cn } from "@vetta-org/ui";
import type { ReactElement, ReactNode, Ref } from "react";

/** Content is fully hidden this close to the header or input box, so nothing overlaps them. */
const HIDDEN_PX = 4;
/** Distance over which content fades in past that edge; also kept as extra safe inset. */
const FADE_PX = 20;

/**
 * Scrolls the whole panel height behind the floating header and input box. Content keeps a
 * safe inset at both ends and is fully hidden behind them, fading out just before; the fade
 * is a mask, so it works on whatever background the host panel has.
 */
export function FadeScrollArea({
	insetTop,
	insetBottom,
	scrollRef,
	children,
	className,
}: {
	insetTop: number;
	insetBottom: number;
	scrollRef?: Ref<HTMLDivElement>;
	children: ReactNode;
	className?: string;
}): ReactElement {
	const top = insetTop - HIDDEN_PX;
	const bottom = insetBottom - HIDDEN_PX;
	const mask = `linear-gradient(to bottom, transparent ${top}px, #000 ${top + FADE_PX}px, #000 calc(100% - ${bottom + FADE_PX}px), transparent calc(100% - ${bottom}px))`;
	return (
		<div
			ref={scrollRef}
			className={cn("absolute inset-0 overflow-y-auto overscroll-contain", className)}
			style={{ paddingTop: insetTop + FADE_PX, paddingBottom: insetBottom + FADE_PX, maskImage: mask, WebkitMaskImage: mask }}
		>
			{children}
		</div>
	);
}
