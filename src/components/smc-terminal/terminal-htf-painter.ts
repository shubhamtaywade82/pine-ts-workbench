import type { HtfLevel } from "./terminal-htf-levels";
import type { PlotLayout, ThemeColors, ViewportState } from "./terminal-types";
import { rgba } from "./terminal-formatters";

const NEUTRAL = "#8CA0BF";

/** Higher-timeframe levels as full-width bands (zones) or lines, labelled at the left edge. */
export function drawHtfLevels(c: CanvasRenderingContext2D, levels: HtfLevel[], layout: PlotLayout, viewport: ViewportState, theme: ThemeColors): void {
  const yOf = (p: number): number => layout.y + ((viewport.maxP - p) / (viewport.maxP - viewport.minP)) * layout.h;
  c.save();
  c.font = '600 8px "IBM Plex Mono", monospace';
  c.textAlign = "left";
  c.textBaseline = "bottom";
  for (const l of levels) {
    const [top, bottom] = [yOf(l.hi), yOf(l.lo)];
    if (bottom < layout.y || top > layout.b) continue;
    const col = l.dir === 1 ? theme.bid : l.dir === -1 ? theme.ask : NEUTRAL;
    if (l.hi > l.lo) {
      c.fillStyle = rgba(col, 0.07);
      c.fillRect(layout.x, top, layout.w, Math.max(1, bottom - top));
    }
    c.strokeStyle = rgba(col, 0.55);
    c.setLineDash([6, 4]);
    for (const y of l.hi > l.lo ? [top, bottom] : [top]) {
      c.beginPath();
      c.moveTo(layout.x, Math.round(y) + 0.5);
      c.lineTo(layout.r, Math.round(y) + 0.5);
      c.stroke();
    }
    c.setLineDash([]);
    c.fillStyle = rgba(col, 0.9);
    c.fillText(l.label, layout.x + 4, top - 2);
  }
  c.restore();
}
