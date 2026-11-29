import type { Bar } from "./terminal-types";

const ATR_BARS = 14;
const AVG_BARS = 20;
const TREND_BARS = 5;
// A trend needs a move of at least this many average ranges; less is drift, and reversal patterns need something to reverse.
const TREND_MIN_ATRS = 1;
/** Bars a candle needs before it can be judged: enough to know its scale and the trend it formed in. */
export const MIN_HISTORY = ATR_BARS + TREND_BARS + 3;

/** Shape of one candle, in absolute price and as shares of its range. All shares are 0 for a zero-range candle. */
export interface Anatomy {
  body: number;
  range: number;
  upper: number;
  lower: number;
  bodyPct: number;
  upperPct: number;
  lowerPct: number;
  isBull: boolean;
}

/** What the bars before a candle say: its scale and the trend it formed in. Never looks at the candle itself or later. */
export interface CandleContext {
  atr: number;
  avgBody: number;
  avgVolume: number;
  /** 1 after a rise, -1 after a fall, 0 in chop. */
  trend: 1 | -1 | 0;
}

export function anatomyOf(b: Bar): Anatomy {
  const range = b.h - b.l;
  const body = Math.abs(b.c - b.o);
  const upper = b.h - Math.max(b.o, b.c);
  const lower = Math.min(b.o, b.c) - b.l;
  const share = (v: number): number => (range > 0 ? v / range : 0);
  return { body, range, upper, lower, bodyPct: share(body), upperPct: share(upper), lowerPct: share(lower), isBull: b.c >= b.o };
}

function averageBefore(bars: Bar[], i: number, n: number, pick: (b: Bar) => number): number {
  const from = Math.max(0, i - n);
  let sum = 0;
  for (let j = from; j < i; j++) sum += pick(bars[j]);
  return i > from ? sum / (i - from) : 0;
}

export function contextAt(bars: Bar[], i: number): CandleContext {
  const atr = averageBefore(bars, i, ATR_BARS, (b) => b.h - b.l);
  const move = i > TREND_BARS ? bars[i - 1].c - bars[i - 1 - TREND_BARS].c : 0;
  const trend = atr > 0 && Math.abs(move) >= atr * TREND_MIN_ATRS ? (move > 0 ? 1 : -1) : 0;
  return {
    atr, trend,
    avgBody: averageBefore(bars, i, AVG_BARS, (b) => Math.abs(b.c - b.o)),
    avgVolume: averageBefore(bars, i, AVG_BARS, (b) => b.v),
  };
}
