import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import { fitView, readableInitialView, zoomView, type CanvasView, type Size } from "../services/canvas-view";

/**
 * Pan and zoom state for the topology canvas. Wheel zoom listens with `passive: false` so it can stop
 * the page from scrolling, and removes the listener when the canvas unmounts.
 */
export function useCanvasViewport(bounds: Size, resetKey: string) {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const ref = useCallback((node: HTMLDivElement | null) => setElement(node), []);
  const [view, setView] = useState<CanvasView>({ x: 0, y: 0, k: 1 });
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;
  const resetRef = useRef(resetKey);
  const fittedRef = useRef(false);

  const viewportSize = useCallback((): Size => {
    if (!element) return { width: 0, height: 0 };
    const rect = element.getBoundingClientRect();
    return { width: rect.width || element.clientWidth, height: rect.height || element.clientHeight };
  }, [element]);

  const fit = useCallback(() => {
    const viewport = viewportSize();
    if (viewport.width <= 0 || viewport.height <= 0) return;
    setView(fitView(boundsRef.current, viewport));
  }, [viewportSize]);

  useEffect(() => {
    if (!element) return;
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const factor = Math.exp(-event.deltaY * 0.0015);
      setView((current) => zoomView(current, event.clientX - rect.left, event.clientY - rect.top, factor));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [element]);

  useEffect(() => {
    const filterChanged = resetRef.current !== resetKey;
    if (filterChanged) resetRef.current = resetKey;
    if (!element || bounds.width <= 0 || bounds.height <= 0) return;
    if (!filterChanged && fittedRef.current) return;
    const viewport = viewportSize();
    if (viewport.width <= 0 || viewport.height <= 0) return;
    setView(readableInitialView(bounds, viewport));
    fittedRef.current = true;
  }, [element, bounds, bounds.width, bounds.height, resetKey, viewportSize]);

  useEffect(() => {
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (fittedRef.current) return;
      if (boundsRef.current.width <= 0 || boundsRef.current.height <= 0) return;
      const viewport = viewportSize();
      if (viewport.width <= 0 || viewport.height <= 0) return;
      setView(readableInitialView(boundsRef.current, viewport));
      fittedRef.current = true;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, viewportSize]);

  const zoomBy = useCallback((factor: number): void => {
    const viewport = viewportSize();
    setView((current) => zoomView(current, viewport.width / 2, viewport.height / 2, factor));
  }, [viewportSize]);

  return {
    ref,
    view,
    setView: setView as Dispatch<SetStateAction<CanvasView>>,
    fit,
    zoomBy
  };
}
