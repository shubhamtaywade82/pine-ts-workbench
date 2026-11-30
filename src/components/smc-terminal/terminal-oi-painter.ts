import type { PlotLayout, ThemeColors, ViewportState } from "./terminal-types";

interface PaintContext { c: CanvasRenderingContext2D; layout: PlotLayout; viewport: ViewportState; theme: ThemeColors }

// The open-interest strip sits above the CVD strip (which spans 18–34% up from the plot bottom).
const TOP_FRACTION = 0.48;
const BOTTOM_FRACTION = 0.36;

/** Open interest at each bar close as a line in its own band, scaled to the visible range. */
export function drawOiStrip({ c, layout, viewport, theme }: PaintContext, oi: number[], range: { i0: number; i1: number }): void {
  const visible = oi.slice(Math.max(0, range.i0), range.i1 + 1).filter((v) => !Number.isNaN(v));
  if (visible.length < 2) return;
  const [lo, hi] = [Math.min(...visible), Math.max(...visible)];
  const span = hi - lo || 1;
  const top = layout.b - layout.h * TOP_FRACTION;
  const height = layout.h * (TOP_FRACTION - BOTTOM_FRACTION);
  const bw = layout.w / viewport.visible;
  const xOf = (i: number): number => layout.x + (i - (viewport.center - viewport.visible / 2)) * bw + bw / 2;
  c.save();
  c.strokeStyle = theme.cyan;
  c.globalAlpha = 0.8;
  c.lineWidth = 1.2;
  c.beginPath();
  let isDrawing = false;
  for (let i = Math.max(0, range.i0); i <= Math.min(range.i1, oi.length - 1); i++) {
    if (Number.isNaN(oi[i])) { isDrawing = false; continue; }
    const y = top + (1 - (oi[i] - lo) / span) * height;
    if (isDrawing) c.lineTo(xOf(i), y); else c.moveTo(xOf(i), y);
    isDrawing = true;
  }
  c.stroke();
  c.font = '600 8px "IBM Plex Mono", monospace';
  c.fillStyle = theme.cyan;
  c.textAlign = "left";
  c.textBaseline = "top";
  c.fillText("OPEN INTEREST", layout.x + 4, top);
  c.restore();
}
