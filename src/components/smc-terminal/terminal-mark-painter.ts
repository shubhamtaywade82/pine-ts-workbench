import type { PlotLayout, ViewportState } from "./terminal-types";
import { rgba } from "./terminal-formatters";

/** Perpetual mark price as a faint dotted line with a small tag: the price liquidations and P&L use. */
export function drawMarkLine(c: CanvasRenderingContext2D, mark: number, layout: PlotLayout, viewport: ViewportState, style: { decimals: number; color: string }): void {
  const { decimals } = style;
  const markColor = rgba(style.color, 0.75);
  if (mark < viewport.minP || mark > viewport.maxP) return;
  const y = Math.round(layout.y + ((viewport.maxP - mark) / (viewport.maxP - viewport.minP)) * layout.h) + 0.5;
  c.save();
  c.strokeStyle = markColor;
  c.setLineDash([1, 3]);
  c.beginPath();
  c.moveTo(layout.x, y);
  c.lineTo(layout.r, y);
  c.stroke();
  c.setLineDash([]);
  c.font = '600 8px "IBM Plex Mono", monospace';
  c.fillStyle = markColor;
  // Left edge: the right side is covered by the depth ladder and price chips.
  c.textAlign = "left";
  c.textBaseline = "bottom";
  c.fillText(`MARK ${mark.toFixed(decimals)}`, layout.x + 4, y - 2);
  c.restore();
}
