import type { Bar } from "./terminal-types";
import type { Swing } from "./terminal-smc";

export type FormationKind =
  | "RANGE" | "ASCENDING TRIANGLE" | "DESCENDING TRIANGLE" | "SYMMETRICAL TRIANGLE"
  | "RISING WEDGE" | "FALLING WEDGE" | "DOUBLE TOP" | "DOUBLE BOTTOM";

export interface Line { i1: number; p1: number; i2: number; p2: number }

/** A formation's geometry at the moment its last pivot was confirmed. */
export interface FormationShape {
  kind: FormationKind;
  /** The side a completed formation usually resolves to; "neutral" means either break counts. */
  dir: "bull" | "bear" | "neutral";
  startIdx: number;
  lastPivotIdx: number;
  upper: Line;
  lower: Line;
  /** Price-distance used for the measured-move target. */
  height: number;
}

const MAX_SPAN_BARS = 80;
const MIN_SPAN_BARS = 10;
const MIN_HEIGHT_ATR = 1.5;
const MAX_HEIGHT_ATR = 15;
// A side whose two pivots differ by less than this many ATRs is treated as flat.
const FLAT_ATR = 0.35;
// Wedges must narrow by at least this share between their first and last pivots; otherwise it is a channel.
const MIN_NARROWING = 0.2;
const DOUBLE_TOLERANCE_ATR = 0.35;
const DOUBLE_MIN_GAP_BARS = 8;

export const lineAt = (l: Line, i: number): number => (l.i2 === l.i1 ? l.p1 : l.p1 + ((l.p2 - l.p1) * (i - l.i1)) / (l.i2 - l.i1));
const lineThrough = (a: Swing, b: Swing): Line => ({ i1: a.idx, p1: a.price, i2: b.idx, p2: b.price });
const flatLine = (i1: number, i2: number, p: number): Line => ({ i1, p1: p, i2, p2: p });

function lastTwo(pivots: Swing[], kind: Swing["kind"]): [Swing, Swing] | undefined {
  const of = pivots.filter((s) => s.kind === kind);
  return of.length >= 2 ? [of[of.length - 2], of[of.length - 1]] : undefined;
}

function geometryKind(dU: number, dL: number, narrowing: number): { kind: FormationKind; dir: FormationShape["dir"] } | undefined {
  const flatU = Math.abs(dU) < FLAT_ATR;
  const flatL = Math.abs(dL) < FLAT_ATR;
  if (flatU && flatL) return { kind: "RANGE", dir: "neutral" };
  if (flatU && dL > 0) return { kind: "ASCENDING TRIANGLE", dir: "bull" };
  if (dU < 0 && flatL) return { kind: "DESCENDING TRIANGLE", dir: "bear" };
  if (dU < 0 && dL > 0) return { kind: "SYMMETRICAL TRIANGLE", dir: "neutral" };
  if (narrowing < MIN_NARROWING) return undefined;
  if (dU > 0 && dL > 0) return { kind: "RISING WEDGE", dir: "bear" };
  if (dU < 0 && dL < 0) return { kind: "FALLING WEDGE", dir: "bull" };
  return undefined;
}

/** Triangles, wedges and ranges from the last two swing highs and lows. */
function lineShape(pivots: Swing[], atr: number): FormationShape | undefined {
  const highs = lastTwo(pivots, "high");
  const lows = lastTwo(pivots, "low");
  if (!highs || !lows) return undefined;
  const startIdx = Math.min(highs[0].idx, lows[0].idx);
  const lastPivotIdx = Math.max(highs[1].idx, lows[1].idx);
  if (lastPivotIdx - startIdx < MIN_SPAN_BARS || lastPivotIdx - startIdx > MAX_SPAN_BARS) return undefined;
  const upper = lineThrough(highs[0], highs[1]);
  const lower = lineThrough(lows[0], lows[1]);
  const widthStart = lineAt(upper, startIdx) - lineAt(lower, startIdx);
  const widthEnd = lineAt(upper, lastPivotIdx) - lineAt(lower, lastPivotIdx);
  const height = Math.max(highs[0].price, highs[1].price) - Math.min(lows[0].price, lows[1].price);
  if (widthStart <= 0 || widthEnd <= 0 || height < MIN_HEIGHT_ATR * atr || height > MAX_HEIGHT_ATR * atr) return undefined;
  const found = geometryKind((highs[1].price - highs[0].price) / atr, (lows[1].price - lows[0].price) / atr, 1 - widthEnd / widthStart);
  return found && { ...found, startIdx, lastPivotIdx, upper, lower, height: widthStart };
}

/** Two equal swing extremes with a real pullback between them; the neckline is that pullback's extreme. */
function doubleShape(bars: Bar[], pivots: Swing[], atr: number): FormationShape | undefined {
  const newest = pivots[pivots.length - 1];
  const pair = newest && lastTwo(pivots, newest.kind);
  if (!pair || pair[1] !== newest) return undefined;
  const [a, b] = pair;
  if (b.idx - a.idx < DOUBLE_MIN_GAP_BARS || b.idx - a.idx > MAX_SPAN_BARS || Math.abs(a.price - b.price) > DOUBLE_TOLERANCE_ATR * atr) return undefined;
  const between = bars.slice(a.idx + 1, b.idx);
  const isTop = newest.kind === "high";
  const neck = isTop ? Math.min(...between.map((x) => x.l)) : Math.max(...between.map((x) => x.h));
  const extreme = isTop ? Math.max(a.price, b.price) : Math.min(a.price, b.price);
  const height = Math.abs(extreme - neck);
  if (height < MIN_HEIGHT_ATR * atr) return undefined;
  const [upper, lower] = isTop ? [flatLine(a.idx, b.idx, extreme), flatLine(a.idx, b.idx, neck)] : [flatLine(a.idx, b.idx, neck), flatLine(a.idx, b.idx, extreme)];
  return { kind: isTop ? "DOUBLE TOP" : "DOUBLE BOTTOM", dir: isTop ? "bear" : "bull", startIdx: a.idx, lastPivotIdx: b.idx, upper, lower, height };
}

/**
 * The formation the confirmed pivots describe right now, if any. Line geometry wins: equal highs inside a range or on
 * the flat top of an ascending triangle are part of that bigger shape, not a double top of their own.
 */
export function shapeFrom(bars: Bar[], pivots: Swing[], atr: number): FormationShape | undefined {
  if (atr <= 0) return undefined;
  return lineShape(pivots, atr) ?? doubleShape(bars, pivots, atr);
}
