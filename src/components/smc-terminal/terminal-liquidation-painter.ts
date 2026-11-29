import type { Liquidation } from "@/lib/binance-perp-feed";
import type { Bar, LabelHit, PlotLayout, ThemeColors, ViewportState } from "./terminal-types";
import { rgba } from "./terminal-formatters";

interface PaintContext {
  c: CanvasRenderingContext2D;
  layout: PlotLayout;
  viewport: ViewportState;
  bw: number;
  labels?: LabelHit[];
}

const MIN_RADIUS = 3;
const MAX_RADIUS = 14;

/** Index of the bar a timestamp falls in (bars sorted by open time), or -1 before the first bar. */
export function barIndexAt(bars: Bar[], time: number): number {
  let lo = 0;
  let hi = bars.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].t <= time) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}

/** Liquidations as bubbles at their bar and price, sized by notional: red for longs wiped out, green for shorts. */
export function drawLiquidations(ctx: PaintContext, bars: Bar[], liquidations: Liquidation[], range: { i0: number; i1: number }, theme: ThemeColors): void {
  if (liquidations.length === 0) return;
  const { c, layout, viewport, bw } = ctx;
  const maxNotional = Math.max(...liquidations.map((l) => l.price * l.quantity));
  c.save();
  for (const l of liquidations) {
    const i = barIndexAt(bars, l.time);
    if (i < range.i0 || i > range.i1 + 1) continue;
    const notional = l.price * l.quantity;
    const r = MIN_RADIUS + (MAX_RADIUS - MIN_RADIUS) * Math.sqrt(notional / maxNotional);
    const x = layout.x + (i - (viewport.center - viewport.visible / 2)) * bw + bw / 2;
    const y = layout.y + ((viewport.maxP - l.price) / (viewport.maxP - viewport.minP)) * layout.h;
    const col = l.side === "long" ? theme.ask : theme.bid;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fillStyle = rgba(col, 0.25);
    c.fill();
    c.strokeStyle = rgba(col, 0.9);
    c.stroke();
    ctx.labels?.push({
      x: x - r, y: y - r, w: 2 * r, h: 2 * r, color: col, title: `${l.side === "long" ? "LONG" : "SHORT"} LIQUIDATED`,
      lines: [`${l.quantity} @ ${l.price} · ${Math.round(notional).toLocaleString()} notional`, "Binance sends at most one liquidation per symbol per second: a sample, not the full tape."],
    });
  }
  c.restore();
}
