import type { Bar } from "./terminal-types";
import { anatomyOf, type Anatomy, type CandleContext } from "./terminal-candle-anatomy";

export type PatternDir = "bull" | "bear" | "neutral";

/** A test returns false for no match, or true / a short measured note when it matches. */
export interface CandlePattern {
  id: string;
  name: string;
  dir: PatternDir;
  bars: 1 | 2 | 3;
  test: (bars: Bar[], i: number, ctx: CandleContext) => boolean | string;
}

const DOJI_BODY = 0.1;
const SMALL_BODY = 0.35;
const WICK_TO_BODY = 2;
const LONG_WICK = 0.55;
const SHORT_WICK = 0.15;
const MARUBOZU_BODY = 0.9;
const BELT_BODY = 0.6;
const BELT_OPEN_WICK = 0.03;
const STRONG_BODY = 0.5;
// Candles smaller than this share of an average range are noise; patterns on them mean nothing.
const MIN_RANGE_ATR = 0.5;
const TWEEZER_ATR = 0.1;

const a = (bars: Bar[], i: number): Anatomy => anatomyOf(bars[i]);
const isReal = (x: Anatomy, ctx: CandleContext): boolean => ctx.atr > 0 && x.range >= ctx.atr * MIN_RANGE_ATR;
const ratio = (wick: number, body: number): string => (body > 0 ? `${(wick / body).toFixed(1)}x BODY` : "NO BODY");
const isStrong = (x: Anatomy, ctx: CandleContext): boolean => x.bodyPct >= STRONG_BODY && x.body >= ctx.avgBody;
const bodyLo = (b: Bar): number => Math.min(b.o, b.c);
const bodyHi = (b: Bar): number => Math.max(b.o, b.c);
const mid = (b: Bar): number => (b.o + b.c) / 2;

function lowerWickHit(bars: Bar[], i: number, ctx: CandleContext): string | false {
  const x = a(bars, i);
  const ok = isReal(x, ctx) && x.bodyPct <= SMALL_BODY && x.bodyPct > 0 && x.lower >= WICK_TO_BODY * x.body && x.lowerPct >= LONG_WICK && x.upperPct <= SHORT_WICK;
  return ok ? `LOWER WICK ${ratio(x.lower, x.body)}` : false;
}

function upperWickHit(bars: Bar[], i: number, ctx: CandleContext): string | false {
  const x = a(bars, i);
  const ok = isReal(x, ctx) && x.bodyPct <= SMALL_BODY && x.bodyPct > 0 && x.upper >= WICK_TO_BODY * x.body && x.upperPct >= LONG_WICK && x.lowerPct <= SHORT_WICK;
  return ok ? `UPPER WICK ${ratio(x.upper, x.body)}` : false;
}

const isDoji = (x: Anatomy, ctx: CandleContext): boolean => isReal(x, ctx) && x.bodyPct <= DOJI_BODY;

const SINGLE: CandlePattern[] = [
  { id: "hammer", name: "HAMMER", dir: "bull", bars: 1, test: (b, i, c) => c.trend === -1 && lowerWickHit(b, i, c) },
  { id: "hanging-man", name: "HANGING MAN", dir: "bear", bars: 1, test: (b, i, c) => c.trend === 1 && lowerWickHit(b, i, c) },
  { id: "inverted-hammer", name: "INVERTED HAMMER", dir: "bull", bars: 1, test: (b, i, c) => c.trend === -1 && upperWickHit(b, i, c) },
  { id: "shooting-star", name: "SHOOTING STAR", dir: "bear", bars: 1, test: (b, i, c) => c.trend === 1 && upperWickHit(b, i, c) },
  {
    id: "dragonfly", name: "DRAGONFLY DOJI", dir: "bull", bars: 1,
    test: (b, i, c) => { const x = a(b, i); return isDoji(x, c) && x.upperPct <= SHORT_WICK && x.lowerPct >= LONG_WICK && "LONG LOWER WICK, NO BODY"; },
  },
  {
    id: "gravestone", name: "GRAVESTONE DOJI", dir: "bear", bars: 1,
    test: (b, i, c) => { const x = a(b, i); return isDoji(x, c) && x.lowerPct <= SHORT_WICK && x.upperPct >= LONG_WICK && "LONG UPPER WICK, NO BODY"; },
  },
  { id: "doji", name: "DOJI", dir: "neutral", bars: 1, test: (b, i, c) => isDoji(a(b, i), c) && "BODY UNDER 10% OF RANGE" },
  {
    id: "bull-marubozu", name: "BULLISH MARUBOZU", dir: "bull", bars: 1,
    test: (b, i, c) => { const x = a(b, i); return x.isBull && x.bodyPct >= MARUBOZU_BODY && x.range >= c.atr && c.atr > 0 && "OPENS AT EXTREME, CLOSES AT HIGH"; },
  },
  {
    id: "bear-marubozu", name: "BEARISH MARUBOZU", dir: "bear", bars: 1,
    test: (b, i, c) => { const x = a(b, i); return !x.isBull && x.bodyPct >= MARUBOZU_BODY && x.range >= c.atr && c.atr > 0 && "OPENS AT EXTREME, CLOSES AT LOW"; },
  },
  {
    id: "bull-belt-hold", name: "BULLISH BELT HOLD", dir: "bull", bars: 1,
    test: (b, i, c) => { const x = a(b, i); return c.trend === -1 && x.isBull && x.lowerPct <= BELT_OPEN_WICK && x.bodyPct >= BELT_BODY && x.range >= c.atr && "OPENS AT EXTREME"; },
  },
  {
    id: "bear-belt-hold", name: "BEARISH BELT HOLD", dir: "bear", bars: 1,
    test: (b, i, c) => { const x = a(b, i); return c.trend === 1 && !x.isBull && x.upperPct <= BELT_OPEN_WICK && x.bodyPct >= BELT_BODY && x.range >= c.atr && "OPENS AT EXTREME"; },
  },
];

function harami(bars: Bar[], i: number, ctx: CandleContext, dir: 1 | -1): string | false {
  const [p, x] = [a(bars, i - 1), a(bars, i)];
  const prevAgainst = dir === 1 ? !p.isBull : p.isBull;
  const inside = bodyLo(bars[i]) >= bodyLo(bars[i - 1]) && bodyHi(bars[i]) <= bodyHi(bars[i - 1]);
  const ok = ctx.trend === -dir && prevAgainst && isStrong(p, ctx) && inside && x.body <= p.body * 0.5;
  return ok ? "INSIDE THE LAST BODY" : false;
}

function engulfing(bars: Bar[], i: number, ctx: CandleContext, dir: 1 | -1): string | false {
  const [p, x] = [a(bars, i - 1), a(bars, i)];
  const colours = dir === 1 ? !p.isBull && x.isBull : p.isBull && !x.isBull;
  const covers = bodyLo(bars[i]) <= bodyLo(bars[i - 1]) && bodyHi(bars[i]) >= bodyHi(bars[i - 1]) && x.body > p.body;
  const ok = ctx.trend === -dir && colours && covers && isReal(x, ctx) && p.body > 0;
  return ok ? `BODY ${(x.body / p.body).toFixed(1)}x THE LAST` : false;
}

function penetration(bars: Bar[], i: number, ctx: CandleContext, dir: 1 | -1): string | false {
  const [p, x] = [a(bars, i - 1), a(bars, i)];
  const [prev, cur] = [bars[i - 1], bars[i]];
  const colours = dir === 1 ? !p.isBull && x.isBull : p.isBull && !x.isBull;
  const beyondMid = dir === 1 ? cur.c > mid(prev) && cur.c < prev.o : cur.c < mid(prev) && cur.c > prev.o;
  const ok = ctx.trend === -dir && colours && isStrong(p, ctx) && beyondMid && isReal(x, ctx);
  return ok ? "CLOSES PAST THE LAST MIDPOINT" : false;
}

function tweezer(bars: Bar[], i: number, ctx: CandleContext, dir: 1 | -1): string | false {
  const [prev, cur] = [bars[i - 1], bars[i]];
  const [p, x] = [a(bars, i - 1), a(bars, i)];
  const same = dir === 1 ? Math.abs(prev.l - cur.l) <= ctx.atr * TWEEZER_ATR : Math.abs(prev.h - cur.h) <= ctx.atr * TWEEZER_ATR;
  const colours = dir === 1 ? !p.isBull && x.isBull : p.isBull && !x.isBull;
  const ok = ctx.trend === -dir && same && colours && isReal(p, ctx) && isReal(x, ctx);
  return ok ? (dir === 1 ? "MATCHING LOWS" : "MATCHING HIGHS") : false;
}

const DOUBLE: CandlePattern[] = [
  { id: "bull-harami", name: "BULLISH HARAMI", dir: "bull", bars: 2, test: (b, i, c) => harami(b, i, c, 1) },
  { id: "bear-harami", name: "BEARISH HARAMI", dir: "bear", bars: 2, test: (b, i, c) => harami(b, i, c, -1) },
  { id: "bull-engulfing", name: "BULLISH ENGULFING", dir: "bull", bars: 2, test: (b, i, c) => engulfing(b, i, c, 1) },
  { id: "bear-engulfing", name: "BEARISH ENGULFING", dir: "bear", bars: 2, test: (b, i, c) => engulfing(b, i, c, -1) },
  { id: "piercing", name: "PIERCING LINE", dir: "bull", bars: 2, test: (b, i, c) => penetration(b, i, c, 1) },
  { id: "dark-cloud", name: "DARK CLOUD COVER", dir: "bear", bars: 2, test: (b, i, c) => penetration(b, i, c, -1) },
  { id: "tweezer-bottom", name: "TWEEZER BOTTOM", dir: "bull", bars: 2, test: (b, i, c) => tweezer(b, i, c, 1) },
  { id: "tweezer-top", name: "TWEEZER TOP", dir: "bear", bars: 2, test: (b, i, c) => tweezer(b, i, c, -1) },
];

function soldiers(bars: Bar[], i: number, ctx: CandleContext, dir: 1 | -1): string | false {
  for (let k = i - 2; k <= i; k++) {
    const x = a(bars, k);
    if ((dir === 1) !== x.isBull || x.bodyPct < STRONG_BODY || !isReal(x, ctx)) return false;
    if (dir === 1 ? x.upperPct > 0.3 : x.lowerPct > 0.3) return false;
    if (k > i - 2 && (dir * (bars[k].c - bars[k - 1].c) <= 0 || bars[k].o < bodyLo(bars[k - 1]) || bars[k].o > bodyHi(bars[k - 1]))) return false;
  }
  return dir === 1 ? "3 HIGHER CLOSES" : "3 LOWER CLOSES";
}

function star(bars: Bar[], i: number, ctx: CandleContext, dir: 1 | -1): string | false {
  const [first, middle, last] = [a(bars, i - 2), a(bars, i - 1), a(bars, i)];
  const firstAgainst = dir === 1 ? !first.isBull : first.isBull;
  const lastWith = dir === 1 ? last.isBull : !last.isBull;
  const recovers = dir === 1 ? bars[i].c > mid(bars[i - 2]) : bars[i].c < mid(bars[i - 2]);
  const ok = firstAgainst && isStrong(first, ctx) && middle.body <= first.body * 0.3 && lastWith && recovers && ctx.trend === -dir;
  return ok ? "SMALL BODY BETWEEN TWO STRONG ONES" : false;
}

function threeInside(bars: Bar[], i: number, ctx: CandleContext, dir: 1 | -1): string | false {
  if (!harami(bars, i - 1, ctx, dir)) return false;
  const confirms = dir === 1 ? bars[i].c > bars[i - 2].o && bars[i].c > bars[i].o : bars[i].c < bars[i - 2].o && bars[i].c < bars[i].o;
  return confirms ? "HARAMI, THEN CLOSE BEYOND ITS OPEN" : false;
}

const TRIPLE: CandlePattern[] = [
  { id: "three-white-soldiers", name: "THREE WHITE SOLDIERS", dir: "bull", bars: 3, test: (b, i, c) => soldiers(b, i, c, 1) },
  { id: "three-black-crows", name: "THREE BLACK CROWS", dir: "bear", bars: 3, test: (b, i, c) => soldiers(b, i, c, -1) },
  { id: "morning-star", name: "MORNING STAR", dir: "bull", bars: 3, test: (b, i, c) => star(b, i, c, 1) },
  { id: "evening-star", name: "EVENING STAR", dir: "bear", bars: 3, test: (b, i, c) => star(b, i, c, -1) },
  { id: "three-inside-up", name: "THREE INSIDE UP", dir: "bull", bars: 3, test: (b, i, c) => threeInside(b, i, c, 1) },
  { id: "three-inside-down", name: "THREE INSIDE DOWN", dir: "bear", bars: 3, test: (b, i, c) => threeInside(b, i, c, -1) },
];

export const CANDLE_PATTERNS: readonly CandlePattern[] = [...SINGLE, ...DOUBLE, ...TRIPLE];
