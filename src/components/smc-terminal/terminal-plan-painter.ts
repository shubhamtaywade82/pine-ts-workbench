import type { PlotLayout, ThemeColors, ViewportState } from "./terminal-types";
import { fmtP } from "./terminal-formatters";
import type { TradePlan } from "./terminal-trade-plan";

const ZONE_ALPHA = 0.07;
const LINE_ALPHA = 0.9;

function drawLevel(c: CanvasRenderingContext2D, y: number, label: string, colors: { line: string; ink: string }, l: PlotLayout): void {
  const color = colors.line;
  c.globalAlpha = LINE_ALPHA;
  c.strokeStyle = color;
  c.lineWidth = 1.2;
  c.setLineDash([6, 4]);
  c.beginPath();
  c.moveTo(l.x, Math.round(y) + 0.5);
  c.lineTo(l.r, Math.round(y) + 0.5);
  c.stroke();
  c.setLineDash([]);
  c.font = '600 9px "IBM Plex Mono", monospace';
  const width = c.measureText(label).width + 10;
  c.fillStyle = color;
  c.fillRect(l.x + 6, y - 8, width, 16);
  c.fillStyle = colors.ink;
  c.textAlign = "left";
  c.textBaseline = "middle";
  c.fillText(label, l.x + 11, y + 0.5);
  c.globalAlpha = 1;
}

/** The planned trade as three dashed levels with the risk and reward zones tinted between them. */
export function drawTradePlan(
  c: CanvasRenderingContext2D, plan: TradePlan, layout: PlotLayout, viewport: ViewportState, theme: ThemeColors, decimals: number,
): void {
  const yOf = (p: number): number => layout.y + ((viewport.maxP - p) / (viewport.maxP - viewport.minP)) * layout.h;
  const [yEntry, yStop, yTarget] = [yOf(plan.entry), yOf(plan.stop), yOf(plan.target)];
  const zone = (from: number, to: number, color: string): void => {
    c.globalAlpha = ZONE_ALPHA;
    c.fillStyle = color;
    c.fillRect(layout.x, Math.min(from, to), layout.w, Math.abs(to - from));
    c.globalAlpha = 1;
  };
  zone(yEntry, yStop, theme.ask);
  zone(yEntry, yTarget, theme.bid);
  const pct = (p: number): string => `${(((p - plan.entry) / plan.entry) * 100).toFixed(2)}%`;
  drawLevel(c, yEntry, `ENTRY ${fmtP(plan.entry, decimals)}`, { line: theme.text, ink: theme.bg0 }, layout);
  drawLevel(c, yStop, `STOP ${fmtP(plan.stop, decimals)}  ${pct(plan.stop)}`, { line: theme.ask, ink: theme.bg0 }, layout);
  drawLevel(c, yTarget, `TARGET ${fmtP(plan.target, decimals)}  ${pct(plan.target)}`, { line: theme.bid, ink: theme.bg0 }, layout);
}
