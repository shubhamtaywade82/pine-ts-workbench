import type { LabelHit, PlotLayout, ThemeColors, ViewportState } from "./terminal-types";
import type { SimulationState } from "./terminal-simulation";
import { drawRoundRect, rgba } from "./terminal-formatters";
import type { FocusFilter } from "./terminal-focus";
import { detectIndicatorEvents, FAST_EMA, indicatorSeries, SLOW_EMA, type IndicatorEvent, type IndicatorSeries } from "./terminal-indicators";

interface PaintContext {
  c: CanvasRenderingContext2D;
  layout: PlotLayout;
  viewport: ViewportState;
  bw: number;
  labels?: LabelHit[];
}

const FONT = '600 8px "IBM Plex Mono", monospace';
const FAST_COLOR = "#3FC1FF";
const SLOW_COLOR = "#C77DFF";
const VWAP_COLOR = "#FFB224";
const NEUTRAL = "#8CA0BF";
// Event tags per density: the lines carry the picture, the tags only mark what just changed.
const MAX_EVENTS = [3, 8, 16] as const;
const LABEL: Record<IndicatorEvent["kind"], string> = {
  "EMA CROSS": `EMA ${FAST_EMA}/${SLOW_EMA}`, "VWAP CROSS": "VWAP", "RSI DIV": "RSI DIV", SQUEEZE: "SQUEEZE", "SQUEEZE BREAK": "SQZ BREAK",
};

const MEANING: Record<IndicatorEvent["kind"], string> = {
  "EMA CROSS": `EMA ${FAST_EMA} crossed EMA ${SLOW_EMA} on this close`,
  "VWAP CROSS": "Closed across session VWAP after 3 closes on the other side",
  "RSI DIV": "Price made a new swing extreme that RSI did not confirm",
  SQUEEZE: "Bollinger band at its narrowest in 100 bars: a move often follows, either way",
  "SQUEEZE BREAK": "First close outside the band after a squeeze",
};

const xOf = (i: number, ctx: PaintContext): number =>
  ctx.layout.x + (i - (ctx.viewport.center - ctx.viewport.visible / 2)) * ctx.bw + ctx.bw / 2;
const yOf = (p: number, ctx: PaintContext): number =>
  ctx.layout.y + ((ctx.viewport.maxP - p) / (ctx.viewport.maxP - ctx.viewport.minP)) * ctx.layout.h;

interface Analysis { series: IndicatorSeries; events: IndicatorEvent[] }
let cache: { bars: unknown; count: number; result: Analysis } | undefined;

function analysisFor(state: SimulationState, count: number): Analysis {
  if (cache && cache.bars === state.bars && cache.count === count) return cache.result;
  const series = indicatorSeries(state.bars, count);
  const result = { series, events: detectIndicatorEvents(state.bars, count, series) };
  cache = { bars: state.bars, count, result };
  return result;
}

function drawCurve(ctx: PaintContext, values: number[], range: { i0: number; i1: number }, col: string, dash: number[] = []): void {
  const { c } = ctx;
  c.strokeStyle = rgba(col, 0.85);
  c.lineWidth = 1.4;
  c.setLineDash(dash);
  c.beginPath();
  let isDrawing = false;
  for (let i = Math.max(0, range.i0); i <= Math.min(range.i1, values.length - 1); i++) {
    if (Number.isNaN(values[i])) continue;
    const [x, y] = [xOf(i, ctx), yOf(values[i], ctx)];
    if (isDrawing) c.lineTo(x, y); else c.moveTo(x, y);
    isDrawing = true;
  }
  c.stroke();
  c.setLineDash([]);
}

function drawEvent(ctx: PaintContext, e: IndicatorEvent, bars: SimulationState["bars"], theme: ThemeColors): void {
  const { c } = ctx;
  const col = e.dir === 1 ? theme.bid : e.dir === -1 ? theme.ask : NEUTRAL;
  const arrow = e.dir === 1 ? " ▲" : e.dir === -1 ? " ▼" : "";
  const text = `${LABEL[e.kind]}${arrow}`;
  const x = xOf(e.idx, ctx);
  const y = e.dir === -1 ? yOf(bars[e.idx].h, ctx) - 30 : yOf(bars[e.idx].l, ctx) + 30;
  if (e.kind === "RSI DIV" && e.fromIdx !== undefined) {
    c.strokeStyle = rgba(col, 0.6);
    c.setLineDash([4, 3]);
    c.beginPath();
    c.moveTo(xOf(e.fromIdx, ctx), yOf(e.dir === 1 ? bars[e.fromIdx].l : bars[e.fromIdx].h, ctx));
    c.lineTo(xOf(e.idx - 5, ctx), yOf(e.price, ctx));
    c.stroke();
    c.setLineDash([]);
  }
  c.font = FONT;
  const w = c.measureText(text).width + 8;
  drawRoundRect(c, x - w / 2, y - 6, w, 12, 4);
  c.fillStyle = "rgba(7,13,26,0.8)";
  c.fill();
  c.strokeStyle = rgba(col, 0.7);
  c.stroke();
  c.fillStyle = col;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(text, x, y + 0.5);
  ctx.labels?.push({ x: x - w / 2, y: y - 6, w, h: 12, title: text, color: col, lines: [MEANING[e.kind]], signal: e.dir ? { kind: e.kind, dir: e.dir } : undefined });
}

/** EMA 9/21 and session VWAP lines, plus the newest indicator events (crosses, RSI divergence, squeezes). */
export function drawIndicatorLayers(
  ctx: PaintContext, state: SimulationState, floor: number, range: { i0: number; i1: number }, theme: ThemeColors, options: { lines: boolean; events: boolean; density: number; focus?: FocusFilter },
): void {
  const { series, events } = analysisFor(state, Math.min(floor, state.bars.length));
  ctx.c.save();
  if (options.lines) {
    drawCurve(ctx, series.slow, range, SLOW_COLOR);
    drawCurve(ctx, series.fast, range, FAST_COLOR);
    drawCurve(ctx, series.vwap, range, VWAP_COLOR, [5, 4]);
  }
  if (options.events) {
    const { focus } = options;
    const passesFocus = (e: IndicatorEvent): boolean => !focus || (e.dir !== 0 && e.idx >= focus.fromIdx && focus.allows(e.kind, e.dir));
    const visible = events.filter((e) => e.idx >= range.i0 && e.idx <= range.i1 && passesFocus(e));
    for (const e of visible.slice(-MAX_EVENTS[Math.max(0, Math.min(2, options.density))])) drawEvent(ctx, e, state.bars, theme);
  }
  ctx.c.restore();
}
