import { useCallback, useEffect, useRef, useState } from "react";

const TALLEST_PX = 60_000;

/**
 * Keeps a mail frame as tall as its content, in the surrounding text colour, and sends clicked links
 * to the browser. The frame itself cannot run scripts, so all of this is done from outside.
 */
export function useMailFrame(onOpenLink: (url: string) => void) {
  const frame = useRef<HTMLIFrameElement>(null);
  const release = useRef<() => void>(undefined);
  const [height, setHeight] = useState<number>();

  const onLoad = useCallback(() => {
    release.current?.();
    const element = frame.current;
    const page = element?.contentDocument;
    if (!element || !page?.body) return;
    const measure = () => setHeight(Math.min(TALLEST_PX, Math.ceil(Math.max(page.documentElement.getBoundingClientRect().height, page.body.scrollHeight))));
    const recolour = () => page.documentElement.style.setProperty("--mail-text", getComputedStyle(element).color);
    const follow = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.("a[href], area[href]");
      if (!link) return;
      event.preventDefault();
      const url = link.getAttribute("href")!.trim();
      if (/^(?:https?:\/\/|mailto:)/iu.test(url)) onOpenLink(url);
    };
    const sizes = new ResizeObserver(measure);
    sizes.observe(page.body);
    // Switching Vetta's theme changes attributes on its root element.
    const theme = new MutationObserver(recolour);
    theme.observe(document.documentElement, { attributes: true });
    page.addEventListener("click", follow);
    page.addEventListener("auxclick", follow);
    recolour();
    measure();
    release.current = () => { sizes.disconnect(); theme.disconnect(); };
  }, [onOpenLink]);
  useEffect(() => () => release.current?.(), []);
  return { frame, height, onLoad };
}
