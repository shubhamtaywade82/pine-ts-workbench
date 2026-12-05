import type { CryptoOptionsPositioning } from "@/lib/crypto-options";
import type { PlotLayout, ThemeColors, ViewportState } from "./terminal-types";
import { fmtP, rgba, tickDecimals } from "./terminal-formatters";

const yOf = (p: number, v: ViewportState, l: PlotLayout): number =>
  l.y + ((v.maxP - p) / (v.maxP - v.minP)) * l.h;

function drawGexLine(
  c: CanvasRenderingContext2D,
  layout: PlotLayout,
  y: number,
  color: string,
  label: string,
  dashed: boolean,
): void {
  const lineY = Math.round(y) + 0.5;
  c.save();
  c.strokeStyle = rgba(color, 0.72);
  c.lineWidth = 1.3;
  if (dashed) c.setLineDash([5, 4]);
  c.beginPath();
  c.moveTo(layout.x, lineY);
  c.lineTo(layout.r, lineY);
  c.stroke();
  c.setLineDash([]);
  c.fillStyle = color;
  c.font = '600 9px "IBM Plex Mono", monospace';
  c.textAlign = "right";
  c.textBaseline = "bottom";
  c.fillText(label, layout.r - 8, lineY - 2);
  c.restore();
}

/** Draws Options Call Wall, Put Wall, Gamma Flip, and Max Neg GEX levels when options data is available. */
export function drawGexLevels(
  c: CanvasRenderingContext2D,
  options: CryptoOptionsPositioning | undefined,
  layout: PlotLayout,
  viewport: ViewportState,
  theme: ThemeColors,
  tick: number,
): void {
  if (!options?.optionsAvailable) return;
  const dec = tickDecimals(tick);
  const items: Array<{ price?: number; color: string; label: string; dashed: boolean }> = [
    { price: options.callWall, color: theme.ask, label: `CALL WALL ${options.callWall ? fmtP(options.callWall, dec) : ""}`, dashed: false },
    { price: options.putWall, color: theme.bid, label: `PUT WALL ${options.putWall ? fmtP(options.putWall, dec) : ""}`, dashed: false },
    { price: options.gammaFlip, color: theme.magenta, label: `γ FLIP ${options.gammaFlip ? fmtP(options.gammaFlip, dec) : ""}`, dashed: true },
    { price: options.maxNegGexStrike, color: theme.amber, label: `-GEX PIVOT ${options.maxNegGexStrike ? fmtP(options.maxNegGexStrike, dec) : ""}`, dashed: true },
  ];
  for (const item of items) {
    if (item.price === undefined || item.price < viewport.minP || item.price > viewport.maxP) continue;
    drawGexLine(c, layout, yOf(item.price, viewport, layout), item.color, item.label, item.dashed);
  }
}
