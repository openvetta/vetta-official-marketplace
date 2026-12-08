import { useEffect, useState } from "react";

/**
 * Live height of an element, following its resizes (e.g. a growing text box). Returns a
 * callback ref, so it also works when the element mounts after the first render.
 */
export function useElementHeight<T extends HTMLElement>(fallback: number): [(element: T | null) => void, number] {
	const [element, setElement] = useState<T | null>(null);
	const [height, setHeight] = useState(fallback);

	useEffect(() => {
		if (!element || typeof ResizeObserver === "undefined") return;
		const update = () => setHeight(element.getBoundingClientRect().height);
		update();
		const observer = new ResizeObserver(update);
		observer.observe(element);
		return () => observer.disconnect();
	}, [element]);

	return [setElement, height];
}
