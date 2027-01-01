import type { Bar } from "./terminal-types";
import { analyzeStructure, findSweeps } from "./terminal-smc";
import { DISPLAY_OPTIONS } from "./terminal-smc-valid";
import { analyzeFlow, detectDivergences, type FlowDir } from "./terminal-flow";
import { computeMarketContext } from "./terminal-market-context";
import { detectCandles } from "./terminal-candles";
import { detectFormations } from "./terminal-formations";
import { detectIndicatorEvents } from "./terminal-indicators";
import { detectOiSignals } from "./terminal-oi-signals";
import { flowReadSignals } from "./terminal-flowread";
import { SPOT_ROUND_TRIP_COST_BPS } from "./terminal-costs";
import { closedRuns, liquidityRunSignals, liquidityRunsFor } from "./terminal-liquidity-run";
import { breakevenWinRate } from "@/lib/lab-stats";
import type { TradeExit } from "@/lib/liquidity-run";

export const HORIZONS = [3, 6, 12, 24] as const;
export const MIN_SAMPLES = 20;

const BPS = 10_000;
const WILSON_Z = 1.96;
// About 70 signal types x 2 sides are judged at once, so a 95% bar passes several by luck on every chart.
// z = 3.29 is a two-sided 0.1% bar, roughly 5% shared across ~50 tests (Bonferroni).
const EDGE_Z = 3.29;
// Rolling baselines inside the detectors need this many bars before they can fire.
const WARMUP_BARS = 20;
// The bias badge is re-read on a rolling window of recent bars, every few bars: a full re-analysis per bar would be quadratic.
const BIAS_WINDOW_BARS = 300;
const BIAS_STEP_BARS = 3;
const BIAS_MIN_BARS = 40;

export interface SignalSample {
  name: string;
  dir: 1 | -1;
  /** Bar whose close is the entry: the first bar at which the signal was actually knowable. */
  idx: number;
}

export interface SignalStat {
  name: string;
  dir: 1 | -1;
  n: number;
  hitPct: number;
  avgNetBps: number;
  baselineHitPct: number;
  ciLowPct: number;
  ciHighPct: number;
  /** The base rate lies outside the signal's win-rate interval at the family-wide EDGE_Z bar, not just 95%. */
  isSignificant: boolean;
  /** Both halves of the history beat (or both lag) the base rate. */
  isConsistent: boolean;
}

const toDir = (dir: FlowDir): 1 | -1 => (dir === "bull" ? 1 : -1);

/** The header's BULLISH / BEARISH read at past bars, using only the bars up to each one. The book is not recorded, so it is left out. */
function biasSignals(bars: Bar[], count: number): SignalSample[] {
  const samples: SignalSample[] = [];
  for (let end = BIAS_MIN_BARS; end <= count; end += BIAS_STEP_BARS) {
    const window = bars.slice(Math.max(0, end - BIAS_WINDOW_BARS), end);
    const bias = computeMarketContext(window, window.length)?.bias;
    if (bias === "BULLISH" || bias === "BEARISH") samples.push({ name: "BIAS", dir: bias === "BULLISH" ? 1 : -1, idx: end - 1 });
  }
  return samples;
}

/** Every directional signal the terminal draws, un-capped, stamped with the bar it became known on. */
export function collectSignals(bars: Bar[], count: number, includeBias: boolean = true, costBps: number = SPOT_ROUND_TRIP_COST_BPS): SignalSample[] {
  const confirmed = bars.slice(0, count);
  const { swingLen } = DISPLAY_OPTIONS;
  const structure = analyzeStructure(confirmed, DISPLAY_OPTIONS);
  const flow = analyzeFlow(bars, count, structure.swings);
  const samples: SignalSample[] = [];
  for (const mark of flow.marks) samples.push({ name: mark.kind === "absorb" ? "ABS" : "EXH", dir: toDir(mark.dir), idx: mark.idx });
  // A swing is only confirmed `swingLen` bars after it forms, so a divergence cannot be traded at its own bar.
  for (const div of detectDivergences(structure.swings, flow.cvd, Infinity)) {
    samples.push({ name: "CVD DIV", dir: toDir(div.dir), idx: div.toIdx + swingLen });
  }
  for (const brk of structure.breaks) samples.push({ name: brk.kind, dir: toDir(brk.dir), idx: brk.idx });
  for (const sweep of findSweeps(confirmed, structure.swings, swingLen, Infinity)) {
    samples.push({ name: "SWEEP", dir: toDir(sweep.dir), idx: sweep.idx });
  }
  // A pattern is knowable at the close of its last candle, the bar it is stamped on. Neutral shapes (doji, spinning top) have no side to test.
  for (const d of detectCandles(bars, count)) if (d.dir !== "neutral") samples.push({ name: d.name, dir: d.dir === "bull" ? 1 : -1, idx: d.endIdx });
  // A break is decided on the close of its bar; a breakout of a named formation is tested apart from a plain retest.
  for (const f of detectFormations(bars, count)) {
    for (const e of f.events) samples.push({ name: e.kind === "BREAKOUT" || e.kind === "BREAKDOWN" ? `${f.kind} BREAK` : e.kind, dir: e.dir, idx: e.idx });
  }
  for (const e of detectIndicatorEvents(bars, count)) if (e.dir !== 0) samples.push({ name: e.kind, dir: e.dir, idx: e.idx });
  for (const s of detectOiSignals(bars, count)) samples.push({ name: s.name, dir: s.dir, idx: s.idx });
  for (const s of flowReadSignals(bars, count)) samples.push(s);
  // A liquidity run only triggers when it still pays after costs, so the signal depends on the venue's rate.
  for (const s of liquidityRunSignals(bars, count, costBps)) samples.push(s);
  if (includeBias) samples.push(...biasSignals(bars, count));
  return samples.filter((s) => s.idx < count);
}

export const netBps = (bars: Bar[], idx: number, horizon: number, dir: 1 | -1, costBps: number): number =>
  (dir * (bars[idx + horizon].c - bars[idx].c) / bars[idx].c) * BPS - costBps;

export interface BracketPlan {
  atr: number;
  stopAtr: number;
  targetAtr: number;
  maxBars: number;
  costBps: number;
}

/**
 * Net bps of a trade entered at the close of `idx` with a stop and target `stopAtr`/`targetAtr` ATRs away, exited at the
 * close of bar `idx + maxBars` if neither is touched. A bar that touches both counts as the stop: intrabar order is unknown.
 */
export function bracketNetBps(bars: Bar[], idx: number, dir: 1 | -1, plan: BracketPlan): number {
  const entry = bars[idx].c;
  const stop = entry - dir * plan.stopAtr * plan.atr;
  const target = entry + dir * plan.targetAtr * plan.atr;
  const toBps = (exit: number): number => ((dir * (exit - entry)) / entry) * BPS - plan.costBps;
  const last = Math.min(idx + plan.maxBars, bars.length - 1);
  for (let i = idx + 1; i <= last; i++) {
    const { h, l } = bars[i];
    if (dir === 1 ? l <= stop : h >= stop) return toBps(stop);
    if (dir === 1 ? h >= target : l <= target) return toBps(target);
  }
  return toBps(bars[last].c);
}

const mean = (values: number[]): number => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
const winShare = (values: number[]): number => (values.length ? (values.filter((v) => v > 0).length / values.length) * 100 : 0);

/** Wilson interval for a win rate at `z` (95% by default), in percent. Stays sane at small n, unlike the normal approximation. */
export function wilsonInterval(wins: number, n: number, z: number = WILSON_Z): [number, number] {
  if (n === 0) return [0, 100];
  const p = wins / n;
  const z2 = z ** 2;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return [(centre - half) * 100, (centre + half) * 100];
}

/** Scores one signal's trade returns (in time order) against the return of taking the same side on every bar. */
export function summariseReturns(name: string, dir: 1 | -1, returns: number[], baseline: number[]): SignalStat {
  const wins = returns.filter((r) => r > 0).length;
  const [ciLowPct, ciHighPct] = wilsonInterval(wins, returns.length);
  const [edgeLowPct, edgeHighPct] = wilsonInterval(wins, returns.length, EDGE_Z);
  const baselineHitPct = winShare(baseline);
  const middle = Math.floor(returns.length / 2);
  const first = winShare(returns.slice(0, middle)) - baselineHitPct;
  const second = winShare(returns.slice(middle)) - baselineHitPct;
  return {
    name, dir, n: returns.length, hitPct: winShare(returns), avgNetBps: mean(returns), baselineHitPct, ciLowPct, ciHighPct,
    isSignificant: returns.length > 0 && (baselineHitPct < edgeLowPct || baselineHitPct > edgeHighPct),
    isConsistent: middle > 0 && Math.sign(first) === Math.sign(second),
  };
}

export function baselineReturns(bars: Bar[], count: number, horizon: number, dir: 1 | -1, costBps: number): number[] {
  const returns: number[] = [];
  for (let i = WARMUP_BARS; i + horizon < count; i++) returns.push(netBps(bars, i, horizon, dir, costBps));
  return returns;
}

/** Trades must not overlap: a signal inside the previous one's holding window is the same trade, not new evidence. */
function withoutOverlap(samples: SignalSample[], horizon: number): SignalSample[] {
  const kept: SignalSample[] = [];
  for (const sample of [...samples].sort((a, b) => a.idx - b.idx)) {
    if (kept.length === 0 || sample.idx - kept[kept.length - 1].idx >= horizon) kept.push(sample);
  }
  return kept;
}

/** Forward-return statistics for every signal type and side over the first `count` confirmed bars. */
export function evaluateSignals(bars: Bar[], count: number, horizon: number, costBps: number = SPOT_ROUND_TRIP_COST_BPS): SignalStat[] {
  const groups = new Map<string, SignalSample[]>();
  for (const s of collectSignals(bars, count, true, costBps)) {
    if (s.idx + horizon >= count) continue;
    const key = `${s.name}|${s.dir}`;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const baselines = { 1: baselineReturns(bars, count, horizon, 1, costBps), "-1": baselineReturns(bars, count, horizon, -1, costBps) };
  const stats: SignalStat[] = [];
  for (const samples of groups.values()) {
    const { name, dir } = samples[0];
    const returns = withoutOverlap(samples, horizon).map((s) => netBps(bars, s.idx, horizon, dir, costBps));
    stats.push(summariseReturns(name, dir, returns, baselines[dir]));
  }
  return stats.sort((a, b) => a.name.localeCompare(b.name) || b.dir - a.dir);
}

/** Liquidity-run trades scored at their own stop and target instead of a fixed holding time. */
export interface LiquidityRunStat {
  dir: 1 | -1;
  /** Trades that have exited; an open one is not counted. */
  n: number;
  hitPct: number;
  ciLowPct: number;
  ciHighPct: number;
  avgNetBps: number;
  /** Average result in units of the money risked. */
  avgR: number;
  /** Win rate at which the average win and loss seen here would break even. */
  breakevenPct?: number;
  exits: Record<TradeExit, number>;
}

/** One row per side that has at least one exited trade over the first `count` confirmed bars. */
export function evaluateLiquidityRuns(bars: Bar[], count: number, costBps: number = SPOT_ROUND_TRIP_COST_BPS): LiquidityRunStat[] {
  const runs = closedRuns(liquidityRunsFor(bars, count, costBps).setups, costBps);
  return ([1, -1] as const).flatMap((dir) => {
    const side = runs.filter((r) => r.dir === dir);
    if (side.length === 0) return [];
    const returns = side.map((r) => r.netBps);
    const [ciLowPct, ciHighPct] = wilsonInterval(returns.filter((r) => r > 0).length, returns.length);
    const exits: Record<TradeExit, number> = { TARGET: 0, STOP: 0, BACK_INSIDE: 0, TIME: 0 };
    for (const r of side) exits[r.end] += 1;
    return [{
      dir, n: side.length, hitPct: winShare(returns), ciLowPct, ciHighPct, avgNetBps: mean(returns),
      avgR: mean(side.map((r) => r.r)), breakevenPct: breakevenWinRate(returns), exits,
    }];
  });
}

export type SignalVerdict = "edge" | "no-edge" | "too-few";

/** An edge needs enough trades, a statistically clear win rate above base, a positive net return, and both halves agreeing. */
export function verdictOf(stat: SignalStat): SignalVerdict {
  if (stat.n < MIN_SAMPLES) return "too-few";
  const beatsBase = stat.isSignificant && stat.hitPct > stat.baselineHitPct;
  return beatsBase && stat.avgNetBps > 0 && stat.isConsistent ? "edge" : "no-edge";
}
