import type { PlotLayout, ThemeColors, ViewportState } from "./terminal-types";
import type { VolumeProfileResult } from "@/lib/flowread-profile";
import { fmtP, rgba, tickDecimals } from "./terminal-formatters";

const PROFILE_WIDTH_PX = 76;

const yOf = (p: number, v: ViewportState, l: PlotLayout): number =>
  l.y + ((v.maxP - p) / (v.maxP - v.minP)) * l.h;

function drawProfileLine(
  c: CanvasRenderingContext2D,
  layout: PlotLayout,
  y: number,
  color: string,
  label: string,
  dashed: boolean,
): void {
  const lineY = Math.round(y) + 0.5;
  c.save();
  c.strokeStyle = rgba(color, dashed ? 0.55 : 0.85);
  c.lineWidth = dashed ? 1 : 1.5;
  if (dashed) c.setLineDash([4, 4]);
  c.beginPath();
  c.moveTo(layout.x, lineY);
  c.lineTo(layout.r, lineY);
  c.stroke();
  c.setLineDash([]);
  c.fillStyle = color;
  c.font = '600 9px "IBM Plex Mono", monospace';
  c.textAlign = "left";
  c.textBaseline = "bottom";
  c.fillText(label, layout.x + 6, lineY - 2);
  c.restore();
}

/** Draws Volume Profile histogram along the left margin plus POC, VAH/VAL, and LVN fast-travel markers. */
export function drawVolumeProfile(
  c: CanvasRenderingContext2D,
  vp: VolumeProfileResult | undefined,
  layout: PlotLayout,
  viewport: ViewportState,
  theme: ThemeColors,
  tick: number,
): void {
  if (!vp || vp.bins.length === 0) return;
  const maxVol = Math.max(...vp.bins.map((b) => b.volume), 1);
  const dec = tickDecimals(tick);

  for (const bin of vp.bins) {
    if (bin.high < viewport.minP || bin.low > viewport.maxP) continue;
    const yTop = yOf(bin.high, viewport, layout);
    const yBot = yOf(bin.low, viewport, layout);
    const barH = Math.max(1.5, yBot - yTop - 1);
    const w = (bin.volume / maxVol) * PROFILE_WIDTH_PX;
    const isVa = bin.price >= vp.val && bin.price <= vp.vah;
    c.fillStyle = rgba(isVa ? theme.cyan : theme.muted, isVa ? 0.22 : 0.11);
    c.fillRect(layout.x, yTop, w, barH);
    const buyW = bin.volume > 0 ? (bin.buyVolume / bin.volume) * w : 0;
    c.fillStyle = rgba(theme.bid, 0.25);
    c.fillRect(layout.x, yTop, buyW, barH);
  }

  for (const lvn of vp.lvns.slice(0, 4)) {
    if (lvn < viewport.minP || lvn > viewport.maxP) continue;
    drawProfileLine(c, layout, yOf(lvn, viewport, layout), theme.violet, `LVN ${fmtP(lvn, dec)}`, true);
  }
  if (vp.vah >= viewport.minP && vp.vah <= viewport.maxP) {
    drawProfileLine(c, layout, yOf(vp.vah, viewport, layout), theme.cyan, `VAH ${fmtP(vp.vah, dec)}`, true);
  }
  if (vp.val >= viewport.minP && vp.val <= viewport.maxP) {
    drawProfileLine(c, layout, yOf(vp.val, viewport, layout), theme.cyan, `VAL ${fmtP(vp.val, dec)}`, true);
  }
  if (vp.poc >= viewport.minP && vp.poc <= viewport.maxP) {
    drawProfileLine(c, layout, yOf(vp.poc, viewport, layout), theme.amber, `POC ${fmtP(vp.poc, dec)}`, false);
  }
}
