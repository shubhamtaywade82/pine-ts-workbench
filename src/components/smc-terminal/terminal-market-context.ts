import type { Bar } from "./terminal-types";
import { analyzeSmc, type SmcAnalysis } from "./terminal-smc";
import { barDelta } from "./terminal-flow";

export type Bias = "BULLISH" | "BEARISH" | "RANGE" | "MIXED";
export type Location = "PREMIUM" | "DISCOUNT" | "EQUILIBRIUM";

export interface Factor {
  name: "STRUCTURE" | "MOMENTUM" | "FLOW" | "BOOK";
  /** -1 (bearish) to +1 (bullish). */
  score: number;
  note: string;
}

export interface MarketContext {
  bias: Bias;
  /** Weighted score, -1..+1. */
  score: number;
  /** How many factors point the same way as the overall score. */
  agree: number;
  total: number;
  factors: Factor[];
  location?: Location;
  /** Net move divided by total path over the recent bars: near 1 is a clean trend, near 0 is chop. */
  efficiency: number;
}

const MIN_BARS = 40;
const FLOW_BARS = 20;
const MOMENTUM_BARS = 20;
const ATR_BARS = 14;
const EFFICIENCY_BARS = 30;
const RECENT_SWINGS = 4;
// Weights favour what price has actually done; the book is easy to spoof, so it counts least.
const WEIGHTS: Record<Factor["name"], number> = { STRUCTURE: 0.35, MOMENTUM: 0.25, FLOW: 0.25, BOOK: 0.15 };
// Raw readings are small (a 55/45 buy split is 0.1), so they are scaled to use the -1..+1 range.
const FLOW_GAIN = 4;
const BOOK_GAIN = 1.5;
const MOMENTUM_ATRS = 3;
const BIAS_THRESHOLD = 0.25;
const RANGE_EFFICIENCY = 0.2;
const RANGE_MAX_SCORE = 0.5;
const AGREE_MIN_SCORE = 0.1;
const PREMIUM_ABOVE = 0.6;
const DISCOUNT_BELOW = 0.4;
// Share of price within which resting size counts toward the bids/asks balance; a fixed distance breaks across symbols.
export const BOOK_WINDOW_FRACTION = 0.005;

const clamp = (v: number, lo = -1, hi = 1): number => Math.min(hi, Math.max(lo, v));

/** Resting bid and ask size within the balance window of `price`. */
export function bookBalance(book: ReadonlyMap<number, number>, tick: number, price: number): { bids: number; asks: number } {
  let bids = 0;
  let asks = 0;
  for (const [idx, size] of book) {
    const p = idx * tick;
    if (Math.abs(p - price) > price * BOOK_WINDOW_FRACTION) continue;
    if (p < price) bids += size;
    else asks += size;
  }
  return { bids, asks };
}

function structureFactor(smc: SmcAnalysis): Factor {
  const labels = smc.swings.slice(-RECENT_SWINGS).map((s) => s.label);
  const swingScore = labels.length ? labels.reduce((sum, l) => sum + (l === "HH" || l === "HL" ? 1 : -1), 0) / labels.length : 0;
  const lastBreak = smc.breaks[smc.breaks.length - 1];
  const breakScore = lastBreak ? (lastBreak.dir === "bull" ? 1 : -1) : 0;
  const note = `${labels.join(" ") || "no swings"}${lastBreak ? ` · last ${lastBreak.kind} ${lastBreak.dir === "bull" ? "▲" : "▼"}` : ""}`;
  return { name: "STRUCTURE", score: clamp(0.6 * swingScore + 0.4 * breakScore), note };
}

function momentumFactor(bars: Bar[], count: number): Factor {
  let range = 0;
  for (let i = count - ATR_BARS; i < count; i++) range += bars[i].h - bars[i].l;
  const atr = range / ATR_BARS || 1;
  const move = (bars[count - 1].c - bars[count - 1 - MOMENTUM_BARS].c) / atr;
  return { name: "MOMENTUM", score: clamp(move / MOMENTUM_ATRS), note: `${move >= 0 ? "+" : ""}${move.toFixed(1)} ATR over ${MOMENTUM_BARS} bars` };
}

function flowFactor(bars: Bar[], count: number): Factor {
  let delta = 0;
  let volume = 0;
  for (let i = count - FLOW_BARS; i < count; i++) {
    delta += barDelta(bars[i]);
    volume += bars[i].v;
  }
  const imbalance = volume > 0 ? delta / volume : 0;
  return { name: "FLOW", score: clamp(imbalance * FLOW_GAIN), note: `buyers ${(50 + imbalance * 50).toFixed(0)}% of volume` };
}

function efficiencyRatio(bars: Bar[], count: number): number {
  let path = 0;
  for (let i = count - EFFICIENCY_BARS + 1; i < count; i++) path += Math.abs(bars[i].c - bars[i - 1].c);
  return path > 0 ? Math.abs(bars[count - 1].c - bars[count - EFFICIENCY_BARS].c) / path : 0;
}

function locationOf(smc: SmcAnalysis, price: number): Location | undefined {
  if (!smc.range || smc.range.hi <= smc.range.lo) return undefined;
  const position = (price - smc.range.lo) / (smc.range.hi - smc.range.lo);
  return position > PREMIUM_ABOVE ? "PREMIUM" : position < DISCOUNT_BELOW ? "DISCOUNT" : "EQUILIBRIUM";
}

/** The overall read of the chart in one label, with the factors behind it. Context for a decision, not a prediction. */
export function computeMarketContext(bars: Bar[], count: number, bookImbalance?: number): MarketContext | undefined {
  if (count < MIN_BARS || count > bars.length) return undefined;
  const smc = analyzeSmc(bars, count);
  const factors = [structureFactor(smc), momentumFactor(bars, count), flowFactor(bars, count)];
  if (bookImbalance !== undefined) {
    factors.push({ name: "BOOK", score: clamp(bookImbalance * BOOK_GAIN), note: `bids ${(50 + bookImbalance * 50).toFixed(0)}% of nearby size` });
  }
  const weight = factors.reduce((sum, f) => sum + WEIGHTS[f.name], 0);
  const score = factors.reduce((sum, f) => sum + WEIGHTS[f.name] * f.score, 0) / weight;
  const efficiency = efficiencyRatio(bars, count);
  const bias: Bias = efficiency < RANGE_EFFICIENCY && Math.abs(score) < RANGE_MAX_SCORE ? "RANGE"
    : score >= BIAS_THRESHOLD ? "BULLISH" : score <= -BIAS_THRESHOLD ? "BEARISH" : "MIXED";
  const agree = factors.filter((f) => Math.abs(f.score) >= AGREE_MIN_SCORE && Math.sign(f.score) === Math.sign(score)).length;
  return { bias, score, agree, total: factors.length, factors, location: locationOf(smc, bars[count - 1].c), efficiency };
}
