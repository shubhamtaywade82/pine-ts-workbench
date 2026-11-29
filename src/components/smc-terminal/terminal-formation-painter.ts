import type { LabelHit, PlotLayout, ThemeColors, ViewportState } from "./terminal-types";
import type { SimulationState } from "./terminal-simulation";
import { drawRoundRect, fmtP, rgba, tickDecimals } from "./terminal-formatters";
import { detectFormations, type Formation, type FormationEvent } from "./terminal-formations";
import { lineAt } from "./terminal-formation-shapes";
import type { FocusFilter } from "./terminal-focus";

interface PaintContext {
  c: CanvasRenderingContext2D;
  layout: PlotLayout;
  viewport: ViewportState;
  bw: number;
  labels?: LabelHit[];
}

const FONT = '700 9px "IBM Plex Mono", monospace';
const SMALL_FONT = '600 8px "IBM Plex Mono", monospace';
const NEUTRAL = "#3FC1FF";
// Newest formations shown per density: one on minimal keeps the chart readable.
const MAX_SHOWN = [1, 3, 6] as const;
const STATUS_LABEL: Record<Formation["status"], string> = {
  forming: "FORMING", confirmed: "CONFIRMED", failed: "FAILED", expired: "EXPIRED", replaced: "REPLACED",
};
const EVENT_LABEL: Record<FormationEvent["kind"], string> = { BREAKOUT: "BREAKOUT ▲", BREAKDOWN: "BREAKDOWN ▼", "FALSE BREAKOUT": "FALSE BREAK", RETEST: "RETEST" };

const xOf = (i: number, ctx: PaintContext): number =>
  ctx.layout.x + (i - (ctx.viewport.center - ctx.viewport.visible / 2)) * ctx.bw + ctx.bw / 2;
const yOf = (p: number, ctx: PaintContext): number =>
  ctx.layout.y + ((ctx.viewport.maxP - p) / (ctx.viewport.maxP - ctx.viewport.minP)) * ctx.layout.h;
const colourOf = (f: Formation, t: ThemeColors): string => (f.dir === "bull" ? t.bid : f.dir === "bear" ? t.ask : NEUTRAL);

let cache: { bars: unknown; count: number; result: Formation[] } | undefined;

function formationsFor(state: SimulationState, count: number): Formation[] {
  if (cache && cache.bars === state.bars && cache.count === count) return cache.result;
  const result = detectFormations(state.bars, count);
  cache = { bars: state.bars, count, result };
  return result;
}

function drawBoundary(ctx: PaintContext, f: Formation, col: string, isLive: boolean): void {
  const { c } = ctx;
  const [a, b] = [f.startIdx, f.endIdx];
  const pts = [[a, lineAt(f.upper, a)], [b, lineAt(f.upper, b)], [b, lineAt(f.lower, b)], [a, lineAt(f.lower, a)]] as const;
  c.beginPath();
  pts.forEach(([i, p], k) => (k ? c.lineTo(xOf(i, ctx), yOf(p, ctx)) : c.moveTo(xOf(i, ctx), yOf(p, ctx))));
  c.closePath();
  c.fillStyle = rgba(col, isLive ? 0.07 : 0.035);
  c.fill();
  c.strokeStyle = rgba(col, isLive ? 0.9 : 0.45);
  c.lineWidth = 1.3;
  for (const line of [f.upper, f.lower]) {
    c.beginPath();
    c.moveTo(xOf(a, ctx), yOf(lineAt(line, a), ctx));
    c.lineTo(xOf(b, ctx), yOf(lineAt(line, b), ctx));
    c.stroke();
  }
}

function drawTag(ctx: PaintContext, x: number, y: number, text: string, col: string, font = FONT): { x: number; y: number; w: number; h: number } {
  const { c } = ctx;
  c.font = font;
  const w = c.measureText(text).width + 10;
  drawRoundRect(c, x - w / 2, y - 7, w, 14, 6);
  c.fillStyle = "rgba(7,13,26,0.85)";
  c.fill();
  c.strokeStyle = rgba(col, 0.85);
  c.stroke();
  c.fillStyle = col;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(text, x, y + 0.5);
  return { x: x - w / 2, y: y - 7, w, h: 14 };
}

function drawEvents(ctx: PaintContext, f: Formation, theme: ThemeColors, decimals: number): void {
  for (const e of f.events) {
    const col = e.dir === 1 ? theme.bid : theme.ask;
    const y = yOf(e.price, ctx) + (e.dir === 1 ? 16 : -16);
    drawTag(ctx, xOf(e.idx, ctx), y, EVENT_LABEL[e.kind], col, SMALL_FONT);
  }
  const brk = f.events.find((e) => e.kind === "BREAKOUT" || e.kind === "BREAKDOWN");
  if (!brk || f.target === undefined || f.status === "failed") return;
  const { c } = ctx;
  const [x0, x1] = [xOf(brk.idx, ctx), xOf(brk.idx + Math.max(6, (f.lastPivotIdx - f.startIdx) / 2), ctx)];
  const y = Math.round(yOf(f.target, ctx)) + 0.5;
  c.strokeStyle = rgba(brk.dir === 1 ? theme.bid : theme.ask, 0.7);
  c.setLineDash([2, 3]);
  c.beginPath();
  c.moveTo(x0, y);
  c.lineTo(x1, y);
  c.stroke();
  c.setLineDash([]);
  drawTag(ctx, x1, y, `TARGET ${fmtP(f.target, decimals)}`, brk.dir === 1 ? theme.bid : theme.ask, SMALL_FONT);
}

function describeFormation(f: Formation, decimals: number): Pick<LabelHit, "title" | "lines" | "signal"> {
  const brk = f.events.find((e) => e.kind === "BREAKOUT" || e.kind === "BREAKDOWN");
  const usual = f.dir === "neutral" ? "breaks either way" : f.dir === "bull" ? "usually breaks up" : "usually breaks down";
  return {
    title: `${f.kind} · ${STATUS_LABEL[f.status]}`,
    lines: [
      `${f.lastPivotIdx - f.startIdx} bars wide, ${usual}`,
      ...(f.events.length ? [`Events: ${f.events.map((e) => e.kind.toLowerCase()).join(", ")}`] : ["No break yet"]),
      ...(f.target !== undefined && f.status !== "failed" ? [`Measured-move target ${fmtP(f.target, decimals)}`] : []),
    ],
    signal: brk ? { kind: `${f.kind} BREAK`, dir: brk.dir } : undefined,
  };
}

function drawFormation(ctx: PaintContext, f: Formation, theme: ThemeColors, decimals: number): void {
  const col = colourOf(f, theme);
  const isLive = f.status === "forming" || f.status === "confirmed";
  drawBoundary(ctx, f, col, isLive);
  const arrow = f.dir === "bull" ? "▲" : f.dir === "bear" ? "▼" : "◆";
  const top = Math.max(lineAt(f.upper, f.startIdx), lineAt(f.upper, f.lastPivotIdx));
  const rect = drawTag(ctx, (xOf(f.startIdx, ctx) + xOf(f.lastPivotIdx, ctx)) / 2, yOf(top, ctx) - 14, `${arrow} ${f.kind} · ${STATUS_LABEL[f.status]}`, col);
  ctx.labels?.push({ ...rect, ...describeFormation(f, decimals), color: col });
  drawEvents(ctx, f, theme, decimals);
}

/** Triangles, wedges, ranges and double tops/bottoms on the visible chart, newest first, with their breaks and targets. */
export function drawFormationLayers(
  ctx: PaintContext, state: SimulationState, floor: number, range: { i0: number; i1: number }, theme: ThemeColors, options: { density: number; focus?: FocusFilter },
): void {
  const { density, focus } = options;
  const all = formationsFor(state, Math.min(floor, state.bars.length));
  const showResolved = density >= 2 && !focus;
  // Focus keeps live shapes and recent breaks whose kind has not been shown by history to lose.
  const passesFocus = (f: Formation): boolean => {
    if (!focus) return true;
    if (f.endIdx < focus.fromIdx || f.status === "failed" || f.status === "expired") return false;
    const brk = f.events.find((e) => e.kind === "BREAKOUT" || e.kind === "BREAKDOWN");
    return !brk || focus.allows(`${f.kind} BREAK`, brk.dir);
  };
  const visible = all.filter((f) => f.endIdx >= range.i0 && f.startIdx <= range.i1 && f.status !== "replaced" && (showResolved || f.status !== "expired") && passesFocus(f));
  const chosen = visible.slice(-MAX_SHOWN[Math.max(0, Math.min(2, density))]);
  const decimals = tickDecimals(state.tick);
  ctx.c.save();
  ctx.c.lineWidth = 1;
  for (const f of chosen) drawFormation(ctx, f, theme, decimals);
  ctx.c.restore();
}
