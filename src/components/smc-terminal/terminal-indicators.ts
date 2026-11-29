import type { Bar } from "./terminal-types";
import { analyzeStructure, SWING_LEN, type Swing } from "./terminal-smc";

export const FAST_EMA = 9;
export const SLOW_EMA = 21;
const RSI_LEN = 14;
const BB_LEN = 20;
const BB_MULT = 2;
// The band is "squeezed" when it is the narrowest it has been over this many bars.
const SQUEEZE_LOOKBACK = 100;
const SQUEEZE_BREAK_BARS = 10;
const DIVERGENCE_MAX_BARS = 60;
const DAY_MS = 86_400_000;
// Price chops around VWAP; a cross only counts after this many closes on the other side, so a wiggle is not news.
const VWAP_HOLD_BARS = 3;

export interface IndicatorSeries {
  fast: number[];
  slow: number[];
  /** Session VWAP, reset at 00:00 UTC (crypto has no session close, so the UTC day is the convention). */
  vwap: number[];
  rsi: number[];
  /** Bollinger band width as a share of the middle band. */
  bandwidth: number[];
  upper: number[];
  lower: number[];
}

export type IndicatorEventKind = "EMA CROSS" | "VWAP CROSS" | "RSI DIV" | "SQUEEZE" | "SQUEEZE BREAK";

export interface IndicatorEvent {
  kind: IndicatorEventKind;
  /** 0 for a squeeze, which only says a move is coming, not which way. */
  dir: 1 | -1 | 0;
  /** The bar on whose close the event became known. */
  idx: number;
  price: number;
  /** RSI divergence only: the earlier pivot it is drawn from. */
  fromIdx?: number;
}

export function ema(values: number[], len: number): number[] {
  const k = 2 / (len + 1);
  const out: number[] = [];
  values.forEach((v, i) => out.push(i === 0 ? v : out[i - 1] + k * (v - out[i - 1])));
  return out;
}

/** Wilder's RSI; NaN until there are `len` changes to average. */
export function rsi(values: number[], len: number = RSI_LEN): number[] {
  const out: number[] = new Array(values.length).fill(NaN);
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < values.length; i++) {
    const change = values[i] - values[i - 1];
    const [g, l] = [Math.max(0, change), Math.max(0, -change)];
    if (i <= len) { gain += g / len; loss += l / len; } else { gain = (gain * (len - 1) + g) / len; loss = (loss * (len - 1) + l) / len; }
    if (i >= len) out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

function sessionVwap(bars: Bar[]): number[] {
  let day = -1;
  let pv = 0;
  let vol = 0;
  return bars.map((b) => {
    const d = Math.floor(b.t / DAY_MS);
    if (d !== day) { day = d; pv = 0; vol = 0; }
    pv += ((b.h + b.l + b.c) / 3) * b.v;
    vol += b.v;
    return vol > 0 ? pv / vol : b.c;
  });
}

function bollinger(closes: number[]): { upper: number[]; lower: number[]; bandwidth: number[] } {
  const upper: number[] = [];
  const lower: number[] = [];
  const bandwidth: number[] = [];
  closes.forEach((_, i) => {
    const win = closes.slice(Math.max(0, i - BB_LEN + 1), i + 1);
    const mean = win.reduce((s, v) => s + v, 0) / win.length;
    const sd = Math.sqrt(win.reduce((s, v) => s + (v - mean) ** 2, 0) / win.length);
    upper.push(mean + BB_MULT * sd);
    lower.push(mean - BB_MULT * sd);
    bandwidth.push(i + 1 >= BB_LEN && mean !== 0 ? (2 * BB_MULT * sd) / mean : NaN);
  });
  return { upper, lower, bandwidth };
}

/** Every series over the first `count` closed bars. Each value uses only bars up to its own index. */
export function indicatorSeries(bars: Bar[], count: number): IndicatorSeries {
  const closed = bars.slice(0, count);
  const closes = closed.map((b) => b.c);
  return { fast: ema(closes, FAST_EMA), slow: ema(closes, SLOW_EMA), vwap: sessionVwap(closed), rsi: rsi(closes), ...bollinger(closes) };
}

const crossed = (a: number[], b: number[], i: number): 1 | -1 | 0 =>
  a[i - 1] <= b[i - 1] && a[i] > b[i] ? 1 : a[i - 1] >= b[i - 1] && a[i] < b[i] ? -1 : 0;

function vwapCross(closes: number[], vwap: number[], bars: Bar[], i: number): 1 | -1 | 0 {
  const dir = crossed(closes, vwap, i);
  if (!dir || i < VWAP_HOLD_BARS) return 0;
  for (let k = i - VWAP_HOLD_BARS; k < i; k++) {
    if (Math.floor(bars[k].t / DAY_MS) !== Math.floor(bars[i].t / DAY_MS) || dir * (closes[k] - vwap[k]) > 0) return 0;
  }
  return dir;
}

function crossEvents(bars: Bar[], s: IndicatorSeries): IndicatorEvent[] {
  const events: IndicatorEvent[] = [];
  const closes = s.fast.map((_, i) => bars[i].c);
  for (let i = SLOW_EMA; i < s.fast.length; i++) {
    const ma = crossed(s.fast, s.slow, i);
    if (ma) events.push({ kind: "EMA CROSS", dir: ma, idx: i, price: s.slow[i] });
    // A new UTC day resets VWAP to the first bar's price; that jump is not a cross.
    const isNewDay = Math.floor(bars[i].t / DAY_MS) !== Math.floor(bars[i - 1].t / DAY_MS);
    const vw = isNewDay ? 0 : vwapCross(closes, s.vwap, bars, i);
    if (vw) events.push({ kind: "VWAP CROSS", dir: vw, idx: i, price: s.vwap[i] });
  }
  return events;
}

function squeezeEvents(bars: Bar[], s: IndicatorSeries): IndicatorEvent[] {
  const events: IndicatorEvent[] = [];
  let squeezedAt = -Infinity;
  for (let i = BB_LEN + SQUEEZE_LOOKBACK; i < s.bandwidth.length; i++) {
    const prior = s.bandwidth.slice(i - SQUEEZE_LOOKBACK, i).filter((v) => !Number.isNaN(v));
    if (prior.length && s.bandwidth[i] <= Math.min(...prior) && i - squeezedAt > SQUEEZE_BREAK_BARS) {
      squeezedAt = i;
      events.push({ kind: "SQUEEZE", dir: 0, idx: i, price: bars[i].c });
      continue;
    }
    if (i - squeezedAt > SQUEEZE_BREAK_BARS) continue;
    const dir = bars[i].c > s.upper[i] ? 1 : bars[i].c < s.lower[i] ? -1 : 0;
    if (dir) { events.push({ kind: "SQUEEZE BREAK", dir, idx: i, price: bars[i].c }); squeezedAt = -Infinity; }
  }
  return events;
}

/** Price makes a lower low while RSI makes a higher low (or the mirror at highs), on pivots already confirmed. */
function divergenceEvents(swings: Swing[], s: IndicatorSeries, count: number): IndicatorEvent[] {
  const events: IndicatorEvent[] = [];
  for (const kind of ["low", "high"] as const) {
    const pivots = swings.filter((p) => p.kind === kind);
    for (let k = 1; k < pivots.length; k++) {
      const [a, b] = [pivots[k - 1], pivots[k]];
      const known = b.idx + SWING_LEN;
      if (known >= count || b.idx - a.idx > DIVERGENCE_MAX_BARS || Number.isNaN(s.rsi[a.idx])) continue;
      const isBull = kind === "low" && b.price < a.price && s.rsi[b.idx] > s.rsi[a.idx];
      const isBear = kind === "high" && b.price > a.price && s.rsi[b.idx] < s.rsi[a.idx];
      if (isBull || isBear) events.push({ kind: "RSI DIV", dir: isBull ? 1 : -1, idx: known, price: b.price, fromIdx: a.idx });
    }
  }
  return events;
}

/** Indicator events over the first `count` closed bars, oldest first. */
export function detectIndicatorEvents(bars: Bar[], count: number, series: IndicatorSeries = indicatorSeries(bars, count)): IndicatorEvent[] {
  const n = Math.min(count, bars.length);
  const swings = analyzeStructure(bars.slice(0, n)).swings;
  return [...crossEvents(bars, series), ...squeezeEvents(bars, series), ...divergenceEvents(swings, series, n)].sort((x, y) => x.idx - y.idx);
}
