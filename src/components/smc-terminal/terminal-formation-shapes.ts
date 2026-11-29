import type { Bar } from "./terminal-types";
import type { Swing } from "./terminal-smc";

export type FormationKind =
  | "RANGE" | "ASCENDING TRIANGLE" | "DESCENDING TRIANGLE" | "SYMMETRICAL TRIANGLE"
  | "RISING WEDGE" | "FALLING WEDGE" | "DOUBLE TOP" | "DOUBLE BOTTOM"
  | "HEAD AND SHOULDERS" | "INVERSE HEAD AND SHOULDERS" | "BULL FLAG" | "BEAR FLAG";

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
// A flag needs a sharp pole into it: at least this many ATRs within POLE_BARS, and a channel at most half that tall.
const POLE_MIN_ATR = 3;
const POLE_BARS = 10;
const FLAG_MAX_POLE_SHARE = 0.5;
const FLAG_MAX_SPAN_BARS = 30;
// The head must stand clear of both shoulders, and the shoulders must be roughly level with each other.
const HEAD_MIN_ATR = 0.5;
const SHOULDER_TOLERANCE_ATR = 1.5;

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

/** A shallow channel drifting against (or level after) a sharp pole: the pole sets the measured move. */
function flagShape(bars: Bar[], shape: Omit<FormationShape, "kind" | "dir">, dU: number, dL: number, atr: number): FormationShape | undefined {
  if (shape.lastPivotIdx - shape.startIdx > FLAG_MAX_SPAN_BARS) return undefined;
  const before = bars.slice(Math.max(0, shape.startIdx - POLE_BARS), shape.startIdx + 1);
  if (before.length < 2) return undefined;
  const top = Math.max(lineAt(shape.upper, shape.startIdx), lineAt(shape.upper, shape.lastPivotIdx));
  const bottom = Math.min(lineAt(shape.lower, shape.startIdx), lineAt(shape.lower, shape.lastPivotIdx));
  const poleUp = top - Math.min(...before.map((b) => b.l));
  const poleDown = Math.max(...before.map((b) => b.h)) - bottom;
  const channel = top - bottom;
  if (poleUp >= POLE_MIN_ATR * atr && channel <= poleUp * FLAG_MAX_POLE_SHARE && dU < FLAT_ATR && dL < FLAT_ATR) {
    return { ...shape, kind: "BULL FLAG", dir: "bull", height: poleUp };
  }
  if (poleDown >= POLE_MIN_ATR * atr && channel <= poleDown * FLAG_MAX_POLE_SHARE && dU > -FLAT_ATR && dL > -FLAT_ATR) {
    return { ...shape, kind: "BEAR FLAG", dir: "bear", height: poleDown };
  }
  return undefined;
}

/** Flags, triangles, wedges and ranges from the last two swing highs and lows. */
function lineShape(bars: Bar[], pivots: Swing[], atr: number): FormationShape | undefined {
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
  if (widthStart <= 0 || widthEnd <= 0 || height > MAX_HEIGHT_ATR * atr) return undefined;
  const [dU, dL] = [(highs[1].price - highs[0].price) / atr, (lows[1].price - lows[0].price) / atr];
  const flag = flagShape(bars, { startIdx, lastPivotIdx, upper, lower, height: widthStart }, dU, dL, atr);
  if (flag) return flag;
  if (height < MIN_HEIGHT_ATR * atr) return undefined;
  const found = geometryKind(dU, dL, 1 - widthEnd / widthStart);
  return found && { ...found, startIdx, lastPivotIdx, upper, lower, height: widthStart };
}

/** Three swing extremes with the middle one beyond both level shoulders; the neckline joins the two pullbacks between. */
function headShouldersShape(pivots: Swing[], atr: number): FormationShape | undefined {
  const newest = pivots[pivots.length - 1];
  if (!newest) return undefined;
  const isTop = newest.kind === "high";
  const ext = pivots.filter((s) => s.kind === newest.kind).slice(-3);
  if (ext.length < 3 || ext[2] !== newest || ext[2].idx - ext[0].idx > MAX_SPAN_BARS) return undefined;
  const [l, head, r] = ext;
  const sign = isTop ? 1 : -1;
  const isHeadClear = sign * (head.price - l.price) >= HEAD_MIN_ATR * atr && sign * (head.price - r.price) >= HEAD_MIN_ATR * atr;
  if (!isHeadClear || Math.abs(l.price - r.price) > SHOULDER_TOLERANCE_ATR * atr) return undefined;
  const opposite = (a: Swing, b: Swing) => pivots.find((s) => s.kind !== newest.kind && s.idx > a.idx && s.idx < b.idx);
  const [n1, n2] = [opposite(l, head), opposite(head, r)];
  if (!n1 || !n2) return undefined;
  const neck = lineThrough(n1, n2);
  const height = sign * (head.price - lineAt(neck, head.idx));
  if (height < MIN_HEIGHT_ATR * atr) return undefined;
  const crown = { i1: l.idx, p1: head.price, i2: r.idx, p2: head.price };
  return {
    kind: isTop ? "HEAD AND SHOULDERS" : "INVERSE HEAD AND SHOULDERS", dir: isTop ? "bear" : "bull",
    startIdx: l.idx, lastPivotIdx: r.idx, upper: isTop ? crown : neck, lower: isTop ? neck : crown, height,
  };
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
 * The formation the confirmed pivots describe right now, if any. Head and shoulders is checked first (most specific),
 * then line geometry, which wins over double tops: equal highs inside a range or on
 * the flat top of an ascending triangle are part of that bigger shape, not a double top of their own.
 */
export function shapeFrom(bars: Bar[], pivots: Swing[], atr: number): FormationShape | undefined {
  if (atr <= 0) return undefined;
  return headShouldersShape(pivots, atr) ?? lineShape(bars, pivots, atr) ?? doubleShape(bars, pivots, atr);
}
