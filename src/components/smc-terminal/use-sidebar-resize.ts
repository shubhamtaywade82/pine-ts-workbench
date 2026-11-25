import React, { useCallback, useRef } from "react";

export const SIDEBAR_MIN_W = 260;
export const SIDEBAR_MAX_W = 720;

/**
 * Drag-resize for the right sidebar. The width is written straight to the grid's CSS variable while
 * dragging (no React renders, no canvas loop restarts) and committed once on release.
 */
export function useSidebarResize(width: number, onCommit: (width: number) => void) {
  const gridRef = useRef<HTMLElement>(null);

  const onResizeStart = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const grid = gridRef.current;
    if (!grid) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const maxW = Math.min(SIDEBAR_MAX_W, grid.clientWidth * 0.6);
    let next = width;
    const move = (ev: PointerEvent): void => {
      next = Math.round(Math.min(maxW, Math.max(SIDEBAR_MIN_W, width + startX - ev.clientX)));
      grid.style.setProperty("--sideW", `${next}px`);
    };
    const end = (): void => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      onCommit(next);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }, [width, onCommit]);

  return { gridRef, onResizeStart };
}
