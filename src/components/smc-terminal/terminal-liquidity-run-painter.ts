import type { LabelHit, PlotLayout, ThemeColors, ViewportState } from "./terminal-types";
import type { LiquiditySetup, Road } from "@/lib/liquidity-run";
import type { SimulationState } from "./terminal-simulation";
import type { FocusFilter } from "./terminal-focus";
import { LRLR_SIGNAL, liquidityRunsFor } from "./terminal-liquidity-run";
import { fmtP, rgba, tickDecimals } from "./terminal-formatters";

interface Scene {
  c: CanvasRenderingContext2D;
  layout: PlotLayout;
  viewport: ViewportState;
  bw: number;
  labels: LabelHit[];
  theme: ThemeColors;
}

const FONT = '600 9px "IBM Plex Mono", monospace';
const ROAD_ALPHA = 0.1;
const WATCH_ALPHA = 0.05;
const BAND_ALPHA = 0.07;
const LABEL_H = 11;

const xOf = (i: number, s: Scene): number => s.layout.x + (i - (s.viewport.center - s.viewport.visible / 2)) * s.bw + s.bw / 2;
const yOf = (p: number, s: Scene): number =>
  s.layout.y + ((s.viewport.maxP - p) / (s.viewport.maxP - s.viewport.minP)) * s.layout.h;

/** Fills a price band from `x0` to the right edge, clipped to the plot. */
function fillBand(s: Scene, a: number, b: number, x0: number, color: string, alpha: number): void {
  const left = Math.max(s.layout.x, x0);
  const top = Math.max(s.layout.y, Math.min(yOf(a, s), yOf(b, s)));
  const bottom = Math.min(s.layout.b, Math.max(yOf(a, s), yOf(b, s)));
  if (left >= s.layout.r || bottom <= top) return;
  s.c.fillStyle = rgba(color, alpha);
  s.c.fillRect(left, top, s.layout.r - left, bottom - top);
}

function level(s: Scene, price: number, x0: number, color: string, text: string, dashed: boolean): void {
  const y = Math.round(yOf(price, s)) + 0.5;
  const left = Math.max(s.layout.x, x0);
  if (y < s.layout.y || y > s.layout.b || left >= s.layout.r) return;
  s.c.strokeStyle = rgba(color, 0.85);
  s.c.lineWidth = 1;
  s.c.setLineDash(dashed ? [5, 4] : []);
  s.c.beginPath();
  s.c.moveTo(left, y);
  s.c.lineTo(s.layout.r, y);
  s.c.stroke();
  s.c.setLineDash([]);
  s.c.fillStyle = color;
  s.c.textAlign = "right";
  s.c.textBaseline = "bottom";
  s.c.fillText(text, s.layout.r - 4, y - 2);
}

function drawRoad(s: Scene, road: Road, x0: number, alpha: number): void {
  fillBand(s, road.band.low, road.band.high, x0, s.theme.amber, BAND_ALPHA);
  fillBand(s, road.edge, road.jam, x0, road.dir === 1 ? s.theme.bid : s.theme.ask, alpha);
}

function drawActive(s: Scene, setup: LiquiditySetup, tick: number): void {
  const dec = tickDecimals(tick);
  const x0 = xOf(setup.breakIdx, s) - s.bw / 2;
  const side = setup.dir === 1 ? "▲" : "▼";
  drawRoad(s, setup.road, x0, ROAD_ALPHA);
  level(s, setup.road.edge, x0, s.theme.violet, `LRLR ${side} EDGE ${fmtP(setup.road.edge, dec)}`, false);
  level(s, setup.target, x0, s.theme.bid, `TARGET ${fmtP(setup.target, dec)}`, true);
  if (setup.stop !== undefined) level(s, setup.stop, x0, s.theme.ask, `STOP ${fmtP(setup.stop, dec)}`, true);
}

/** The trigger mark of a traded setup, with its entry and outcome on hover. */
function drawTrigger(s: Scene, setup: LiquiditySetup, state: SimulationState): void {
  const bar = state.bars[setup.triggerIdx!]!;
  const x = xOf(setup.triggerIdx!, s);
  const y = setup.dir === 1 ? yOf(bar.l, s) + 22 : yOf(bar.h, s) - 22;
  if (x < s.layout.x || x > s.layout.r || y < s.layout.y || y > s.layout.b) return;
  const dec = tickDecimals(state.tick);
  const color = setup.dir === 1 ? s.theme.bid : s.theme.ask;
  const text = setup.dir === 1 ? "LR ▲" : "LR ▼";
  s.c.fillStyle = color;
  s.c.textAlign = "center";
  s.c.textBaseline = "middle";
  s.c.fillText(text, x, y);
  const width = s.c.measureText(text).width;
  s.labels.push({
    x: x - width / 2, y: y - LABEL_H / 2, w: width, h: LABEL_H, color, signal: { kind: LRLR_SIGNAL, dir: setup.dir },
    title: `Liquidity run ${setup.dir === 1 ? "long" : "short"}`,
    lines: [
      `Entry ${fmtP(setup.entry!, dec)} · stop ${fmtP(setup.stop!, dec)} · target ${fmtP(setup.target, dec)}`,
      `${setup.netRr!.toFixed(2)}R after costs · ${setup.end ? `exit ${setup.end} at ${fmtP(setup.exit!, dec)}` : "still open"}`,
    ],
  });
}

/** Shades the road being watched or traded, its edge, stop and target, and marks past triggers. */
export function drawLiquidityRun(s: Scene, state: SimulationState, floor: number, focus?: FocusFilter): void {
  const count = Math.min(floor, state.bars.length);
  const { setups, watching } = liquidityRunsFor(state.bars, count, state.costBps);
  const { c } = s;
  c.save();
  c.font = FONT;
  for (const road of watching) {
    drawRoad(s, road, xOf(count - 1, s), WATCH_ALPHA);
    level(s, road.edge, xOf(count - 1, s), s.theme.violet, `ROAD ${road.dir === 1 ? "▲" : "▼"}`, true);
  }
  for (const setup of setups) {
    if (setup.phase !== "DONE") drawActive(s, setup, state.tick);
    if (setup.triggerIdx === undefined) continue;
    if (focus && setup.triggerIdx < focus.fromIdx) continue;
    drawTrigger(s, setup, state);
  }
  c.restore();
}
