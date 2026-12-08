import { useEffect, useRef, type RefObject } from "react";

const NEAR_BOTTOM_PX = 48;

/**
 * Follows new content while the reader is at the bottom, and leaves them alone once they
 * scroll up to read something earlier.
 */
export function useStickToBottom(dependency: unknown): RefObject<HTMLDivElement | null> {
	const ref = useRef<HTMLDivElement | null>(null);
	const pinned = useRef(true);

	useEffect(() => {
		const element = ref.current;
		if (!element) return;
		const onScroll = () => {
			pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < NEAR_BOTTOM_PX;
		};
		element.addEventListener("scroll", onScroll, { passive: true });
		return () => element.removeEventListener("scroll", onScroll);
	}, []);

	useEffect(() => {
		const element = ref.current;
		if (element && pinned.current) element.scrollTop = element.scrollHeight;
	}, [dependency]);

	return ref;
}
