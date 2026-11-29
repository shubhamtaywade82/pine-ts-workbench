import type { Bar, LabelHit, PlotLayout, ThemeColors, ViewportState } from "./terminal-types";
import type { SimulationState } from "./terminal-simulation";
import { drawRoundRect, rgba } from "./terminal-formatters";
import { detectCandles, detectForming, type CandleDetection } from "./terminal-candles";
import type { FocusFilter } from "./terminal-focus";

interface PaintContext {
  c: CanvasRenderingContext2D;
  layout: PlotLayout;
  viewport: ViewportState;
  bw: number;
  labels?: LabelHit[];
}

interface Rect { x: number; y: number; w: number; h: number }

const FONT = '700 9px "IBM Plex Mono", monospace';
const NOTE_FONT = '600 8px "IBM Plex Mono", monospace';
const NEUTRAL = "#8CA0BF";
const PILL_H = 15;
const GAP = 7;
// How many of the newest labels may show at each density, and how many of those carry their measured note.
const MAX_LABELS = [3, 8, 20] as const;
// Notes and formation boxes only on the newest few: on every label they bury the candles.
const MAX_DETAILED = 3;

const xOf = (i: number, ctx: PaintContext): number =>
  ctx.layout.x + (i - (ctx.viewport.center - ctx.viewport.visible / 2)) * ctx.bw + ctx.bw / 2;
const yOf = (p: number, ctx: PaintContext): number =>
  ctx.layout.y + ((ctx.viewport.maxP - p) / (ctx.viewport.maxP - ctx.viewport.minP)) * ctx.layout.h;
const colourOf = (d: CandleDetection, t: ThemeColors): string => (d.dir === "bull" ? t.bid : d.dir === "bear" ? t.ask : NEUTRAL);
const overlaps = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

let cache: { bars: unknown; count: number; result: CandleDetection[] } | undefined;

function candlesFor(state: SimulationState, count: number): CandleDetection[] {
  if (cache && cache.bars === state.bars && cache.count === count) return cache.result;
  const result = detectCandles(state.bars, count);
  cache = { bars: state.bars, count, result };
  return result;
}

function extremes(bars: Bar[], d: CandleDetection): { hi: number; lo: number } {
  let hi = -Infinity;
  let lo = Infinity;
  for (let k = d.startIdx; k <= d.endIdx; k++) { hi = Math.max(hi, bars[k].h); lo = Math.min(lo, bars[k].l); }
  return { hi, lo };
}

function drawFormationBox(ctx: PaintContext, d: CandleDetection, ext: { hi: number; lo: number }, col: string): void {
  const x0 = xOf(d.startIdx, ctx) - ctx.bw * 0.5;
  const x1 = xOf(d.endIdx, ctx) + ctx.bw * 0.5;
  const y0 = yOf(ext.hi, ctx) - 3;
  const y1 = yOf(ext.lo, ctx) + 3;
  ctx.c.strokeStyle = rgba(col, d.status === "forming" ? 0.45 : 0.8);
  ctx.c.lineWidth = 1;
  ctx.c.setLineDash([3, 3]);
  drawRoundRect(ctx.c, x0, y0, x1 - x0, y1 - y0, 3);
  ctx.c.stroke();
  ctx.c.setLineDash([]);
}

interface LabelLayout { text: string; centre: number; rect: Rect; footprint: Rect; note?: string; noteY: number }

function layoutLabel(ctx: PaintContext, d: CandleDetection, ext: { hi: number; lo: number }, showNote: boolean): LabelLayout {
  const { c } = ctx;
  const arrow = d.dir === "bull" ? "▲" : d.dir === "bear" ? "▼" : "◆";
  const text = `${arrow} ${d.name}${d.status === "forming" ? " ?" : ""}`;
  c.font = FONT;
  const w = c.measureText(text).width + 12;
  const centre = (xOf(d.startIdx, ctx) + xOf(d.endIdx, ctx)) / 2;
  const isBelow = d.dir === "bull";
  const y = isBelow ? yOf(ext.lo, ctx) + GAP : yOf(ext.hi, ctx) - GAP - PILL_H;
  const rect = { x: centre - w / 2, y, w, h: PILL_H };
  const note = showNote && d.note ? [d.note, ...d.also].join(" · ") : undefined;
  const noteY = isBelow ? y + PILL_H + 7 : y - 6;
  c.font = NOTE_FONT;
  const noteW = note ? c.measureText(note).width : 0;
  // The note is part of the footprint: checking only the pill lets a note land on top of a neighbouring label.
  const footprint = note
    ? { x: Math.min(rect.x, centre - noteW / 2), y: Math.min(rect.y, noteY - 5), w: Math.max(w, noteW), h: PILL_H + 12 }
    : rect;
  return { text, centre, rect, footprint, note, noteY };
}

/** Draws one pill (and its note); returns the space it took, or undefined when it would collide with one already drawn. */
function drawPill(ctx: PaintContext, d: CandleDetection, ext: { hi: number; lo: number }, col: string, taken: Rect[], showNote: boolean): Rect | undefined {
  const { c } = ctx;
  const { text, centre, rect, footprint, note, noteY } = layoutLabel(ctx, d, ext, showNote);
  if (taken.some((r) => overlaps(r, footprint))) return undefined;
  const isForming = d.status === "forming";
  drawRoundRect(c, rect.x, rect.y, rect.w, rect.h, 7);
  c.fillStyle = rgba(col, isForming ? 0.08 : 0.18);
  c.fill();
  c.strokeStyle = rgba(col, isForming ? 0.5 : 0.95);
  if (isForming) c.setLineDash([3, 2]);
  c.stroke();
  c.setLineDash([]);
  c.font = FONT;
  c.fillStyle = isForming ? rgba(col, 0.7) : col;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(text, centre, rect.y + PILL_H / 2 + 0.5);
  if (note) {
    c.font = NOTE_FONT;
    c.fillStyle = rgba(col, 0.75);
    c.fillText(note, centre, noteY);
  }
  return footprint;
}

function drawDetection(ctx: PaintContext, bars: Bar[], d: CandleDetection, theme: ThemeColors, taken: Rect[], detail: { note: boolean; box: boolean }): void {
  const ext = extremes(bars, d);
  const col = colourOf(d, theme);
  const rect = drawPill(ctx, d, ext, col, taken, detail.note);
  if (!rect) return;
  taken.push(rect);
  ctx.labels?.push({
    ...rect, title: d.name, color: col,
    lines: [
      `${d.dir === "neutral" ? "Neutral" : d.dir === "bull" ? "Bullish" : "Bearish"} ${d.endIdx > d.startIdx ? `${d.endIdx - d.startIdx + 1}-candle ` : ""}pattern${d.status === "forming" ? ", still forming" : ", confirmed on close"}`,
      ...(d.note ? [d.note] : []),
      ...(d.also.length ? [`Also: ${d.also.join(", ")}`] : []),
    ],
    signal: d.dir !== "neutral" && d.status === "confirmed" ? { kind: d.name, dir: d.dir === "bull" ? 1 : -1 } : undefined,
  });
  if (detail.box && d.endIdx > d.startIdx) drawFormationBox(ctx, d, ext, col);
}

/** Named candlestick patterns on visible closed candles, newest first, so the latest read always wins a crowded spot. */
export function drawCandleLayers(
  ctx: PaintContext, state: SimulationState, floor: number, range: { i0: number; i1: number }, theme: ThemeColors, options: { density: number; anatomy: boolean; focus?: FocusFilter },
): void {
  const all = candlesFor(state, Math.min(floor, state.bars.length));
  const isNeutralShown = options.density >= 2 && !options.focus;
  const passesFocus = (d: CandleDetection): boolean =>
    !options.focus || (d.endIdx >= options.focus.fromIdx && d.dir !== "neutral" && options.focus.allows(d.name, d.dir === "bull" ? 1 : -1));
  const visible = all.filter((d) => d.endIdx >= range.i0 && d.startIdx <= range.i1 && (isNeutralShown || d.dir !== "neutral") && passesFocus(d));
  const chosen = visible.slice(-MAX_LABELS[Math.max(0, Math.min(2, options.density))]).reverse();
  const taken: Rect[] = [];
  ctx.c.save();
  chosen.forEach((d, k) => drawDetection(ctx, state.bars, d, theme, taken, { note: options.anatomy && k < MAX_DETAILED, box: k < MAX_DETAILED }));
  ctx.c.restore();
}

let formingCache: { key: string; result?: CandleDetection } | undefined;

/** The provisional pattern on the live candle; drawn faded on the overlay because that candle changes every tick. */
export function drawFormingCandleLabel(ctx: PaintContext, state: SimulationState, theme: ThemeColors, options: { density: number; anatomy: boolean }): void {
  const idx = state.bars.length - 1;
  const b = state.bars[idx];
  if (state.shown === undefined || !b) return;
  const key = `${idx}|${b.o}|${b.h}|${b.l}|${b.c}`;
  if (formingCache?.key !== key) formingCache = { key, result: detectForming(state.bars, idx) };
  const d = formingCache.result;
  if (!d || (d.dir === "neutral" && options.density < 2)) return;
  ctx.c.save();
  drawDetection(ctx, state.bars, d, theme, [], { note: options.anatomy, box: true });
  ctx.c.restore();
}
