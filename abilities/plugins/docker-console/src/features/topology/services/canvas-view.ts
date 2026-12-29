export interface CanvasView {
  x: number;
  y: number;
  k: number;
}

export interface Size {
  width: number;
  height: number;
}

export const MIN_SCALE = 0.2;
export const MAX_SCALE = 2.5;
export const READABLE_MIN_SCALE = 0.9;

export function clampScale(k: number): number {
  return Math.min(Math.max(k, MIN_SCALE), MAX_SCALE);
}

/** Zoom around a point in viewport coordinates, so the content under the cursor stays put. */
export function zoomView(view: CanvasView, pointX: number, pointY: number, factor: number): CanvasView {
  const k = clampScale(view.k * factor);
  const ratio = k / view.k;
  return {
    k,
    x: pointX - (pointX - view.x) * ratio,
    y: pointY - (pointY - view.y) * ratio
  };
}

/** Fit the content into the viewport and center it. Used by the fit-to-window button. */
export function fitView(bounds: Size, viewport: Size, padding = 28): CanvasView {
  if (bounds.width <= 0 || bounds.height <= 0 || viewport.width <= 0 || viewport.height <= 0) {
    return { x: 0, y: 0, k: 1 };
  }
  const availableWidth = Math.max(viewport.width - padding * 2, 1);
  const availableHeight = Math.max(viewport.height - padding * 2, 1);
  const k = clampScale(Math.min(availableWidth / bounds.width, availableHeight / bounds.height, 1.15));
  return {
    k,
    x: (viewport.width - bounds.width * k) / 2,
    y: (viewport.height - bounds.height * k) / 2
  };
}

/**
 * Initial view: keep the zoom at least readable. When the content is larger than the viewport it
 * starts at the top-left with padding (where the problem projects are placed) and pans from there.
 */
export function readableInitialView(bounds: Size, viewport: Size, padding = 24, minScale = READABLE_MIN_SCALE): CanvasView {
  if (bounds.width <= 0 || bounds.height <= 0 || viewport.width <= 0 || viewport.height <= 0) {
    return { x: 0, y: 0, k: 1 };
  }
  const fitted = fitView(bounds, viewport, padding);
  const k = clampScale(Math.max(fitted.k, minScale));
  const contentWidth = bounds.width * k;
  const contentHeight = bounds.height * k;
  const availableWidth = Math.max(viewport.width - padding * 2, 0);
  const availableHeight = Math.max(viewport.height - padding * 2, 0);
  return {
    k,
    x: contentWidth <= availableWidth ? (viewport.width - contentWidth) / 2 : padding,
    y: contentHeight <= availableHeight ? (viewport.height - contentHeight) / 2 : padding
  };
}
