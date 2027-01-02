import type { Bar } from "./terminal-types";
import { SPOT_ROUND_TRIP_COST_BPS } from "./terminal-costs";
import { evaluateSignals, type SignalStat } from "./terminal-signal-stats";

export const HISTORY_HORIZON = 6;
// Only what happened recently is drawn in focus mode: older labels describe a market that has moved on.
const FOCUS_BARS = 40;
// A signal is hidden only once the loaded history clearly shows it doing worse than taking the same side at random.
const MIN_TRADES_TO_HIDE = 15;
// Measured on BTC/ETH/SOL perps (5m–1h, 4500 bars each): an untouched zone 3–5 ATR from price was reached within 24 bars
// about 20% of the time, beyond 5 ATR about 1–2%; within 1 ATR about 80%. Farther zones are not today's decision.
const MAX_ZONE_ATR = 3;
const ATR_LEN = 14;

// Keyed by bar array: the chart and each watched timeframe hold their own, and a single slot made them evict each other.
const cache = new WeakMap<Bar[], { count: number; costBps: number; stats: Map<string, SignalStat> }>();

/** Back-test of every signal over the loaded bars, computed once per closed bar and shared by the chart and tooltips. */
export function historyStats(bars: Bar[], count: number, costBps: number = SPOT_ROUND_TRIP_COST_BPS): Map<string, SignalStat> {
  const hit = cache.get(bars);
  if (hit && hit.count === count && hit.costBps === costBps) return hit.stats;
  const stats = new Map(evaluateSignals(bars, count, HISTORY_HORIZON, costBps).map((s) => [`${s.name}|${s.dir}`, s]));
  cache.set(bars, { count, costBps, stats });
  return stats;
}

/** Whether a signal has earned its place on the chart, judged on the loaded history. Unknown signals are given the benefit of the doubt. */
export const isEvidenceOk = (stat: SignalStat | undefined): boolean =>
  !stat || stat.n < MIN_TRADES_TO_HIDE || stat.avgNetBps >= 0 || stat.hitPct > stat.baselineHitPct;

export interface FocusFilter {
  /** Labels ending before this bar are not drawn. */
  fromIdx: number;
  allows: (name: string, dir: 1 | -1) => boolean;
  /** Whether a price zone is within reach of the last close. */
  isNear: (lo: number, hi: number) => boolean;
}

function averageTrueRange(bars: Bar[], count: number): number {
  const from = Math.max(1, count - ATR_LEN);
  let total = 0;
  for (let i = from; i < count; i++) total += Math.max(bars[i].h, bars[i - 1].c) - Math.min(bars[i].l, bars[i - 1].c);
  return count > from ? total / (count - from) : 0;
}

/** The filter focus mode applies to every label layer: recent, directional, and not shown by history to lose. */
export function buildFocusFilter(bars: Bar[], count: number, costBps?: number): FocusFilter {
  const stats = historyStats(bars, count, costBps);
  const close = bars[count - 1]?.c ?? 0;
  const reach = averageTrueRange(bars, count) * MAX_ZONE_ATR;
  return {
    fromIdx: count - FOCUS_BARS,
    allows: (name, dir) => isEvidenceOk(stats.get(`${name}|${dir}`)),
    isNear: (lo, hi) => reach === 0 || (lo - close <= reach && close - hi <= reach),
  };
}
