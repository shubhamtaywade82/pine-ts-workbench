import type { Bar } from "./terminal-types";
import { analyzeStructure, SWING_LEN, type Swing } from "./terminal-smc";
import { contextAt } from "./terminal-candle-anatomy";
import { lineAt, shapeFrom, type FormationShape } from "./terminal-formation-shapes";

export type FormationStatus = "forming" | "confirmed" | "failed" | "expired" | "replaced";
export type FormationEventKind = "BREAKOUT" | "BREAKDOWN" | "FALSE BREAKOUT" | "RETEST";

export interface FormationEvent {
  kind: FormationEventKind;
  idx: number;
  dir: 1 | -1;
  price: number;
}

export interface Formation extends FormationShape {
  id: string;
  /** The bar whose close confirmed the last pivot: the first moment this formation was knowable. */
  detectedAt: number;
  status: FormationStatus;
  /** Last bar the formation applies to: its resolution, or the newest closed bar while still forming. */
  endIdx: number;
  events: FormationEvent[];
  /** Measured-move target after a break. */
  target?: number;
}

// A close must clear the line by this share of ATR to count as a break, not a poke.
const BREAK_BUFFER_ATR = 0.1;
const RETEST_TOUCH_ATR = 0.2;
const FALSE_BREAK_BARS = 3;
const RETEST_WINDOW_BARS = 12;

interface Lifecycle { status: FormationStatus; endIdx: number; events: FormationEvent[]; target?: number; brokeAt?: number; brokeDir?: 1 | -1 }

function breakOf(f: FormationShape, bar: Bar, i: number, buffer: number): 1 | -1 | 0 {
  if (bar.c > lineAt(f.upper, i) + buffer) return 1;
  if (bar.c < lineAt(f.lower, i) - buffer) return -1;
  return 0;
}

/** After a break: a quick close back inside is a false breakout; a later touch of the broken line that holds is a retest. */
function afterBreak(f: FormationShape, bars: Bar[], i: number, life: Lifecycle, buffer: number, atr: number): boolean {
  const dir = life.brokeDir!;
  const level = dir === 1 ? lineAt(f.upper, i) : lineAt(f.lower, i);
  const bar = bars[i];
  if (i - life.brokeAt! <= FALSE_BREAK_BARS && dir * (bar.c - level) < -buffer) {
    life.events.push({ kind: "FALSE BREAKOUT", idx: i, dir: dir === 1 ? -1 : 1, price: bar.c });
    life.status = "failed";
    life.endIdx = i;
    return true;
  }
  const touched = dir === 1 ? bar.l <= level + RETEST_TOUCH_ATR * atr : bar.h >= level - RETEST_TOUCH_ATR * atr;
  if (touched && dir * (bar.c - level) > 0 && !life.events.some((e) => e.kind === "RETEST")) {
    life.events.push({ kind: "RETEST", idx: i, dir, price: level });
  }
  return i - life.brokeAt! >= RETEST_WINDOW_BARS;
}

/** Walks the formation forward from the bar it became known, up to `stopAt`, and records what happened to it. */
function evolve(f: FormationShape, bars: Bar[], from: number, stopAt: number, atr: number): Lifecycle {
  const buffer = BREAK_BUFFER_ATR * atr;
  const life: Lifecycle = { status: "forming", endIdx: stopAt, events: [] };
  const lifeSpan = f.lastPivotIdx - f.startIdx;
  for (let i = from; i <= stopAt; i++) {
    if (life.brokeDir !== undefined) {
      if (afterBreak(f, bars, i, life, buffer, atr)) return life;
      continue;
    }
    const dir = breakOf(f, bars[i], i, buffer);
    if (dir === 0) {
      if (i - f.lastPivotIdx > lifeSpan) return { ...life, status: "expired", endIdx: i };
      continue;
    }
    const level = dir === 1 ? lineAt(f.upper, i) : lineAt(f.lower, i);
    life.events.push({ kind: dir === 1 ? "BREAKOUT" : "BREAKDOWN", idx: i, dir, price: bars[i].c });
    const isExpected = f.dir === "neutral" || (f.dir === "bull") === (dir === 1);
    Object.assign(life, { status: isExpected ? "confirmed" : "failed", endIdx: i, brokeAt: i, brokeDir: dir, target: level + dir * f.height });
  }
  return life;
}

const sameShape = (a: FormationShape, b: FormationShape): boolean => a.kind === b.kind && a.startIdx === b.startIdx && a.lastPivotIdx === b.lastPivotIdx;

/** Candidate formations in the order they became knowable, one per confirmed pivot that completes a new shape. */
function candidates(bars: Bar[], swings: Swing[], count: number): { shape: FormationShape; detectedAt: number }[] {
  const found: { shape: FormationShape; detectedAt: number }[] = [];
  for (let k = 0; k < swings.length; k++) {
    const detectedAt = swings[k].idx + SWING_LEN;
    if (detectedAt >= count) break;
    const shape = shapeFrom(bars, swings.slice(0, k + 1), contextAt(bars, detectedAt).atr);
    if (shape && !found.some((c) => sameShape(c.shape, shape))) found.push({ shape, detectedAt });
  }
  return found;
}

/**
 * Chart formations over the first `count` closed bars, each judged only from pivots confirmed by the bar it is stamped
 * on. A newer formation replaces an older one still forming; resolved ones keep their outcome.
 */
export function detectFormations(bars: Bar[], count: number): Formation[] {
  const n = Math.min(count, bars.length);
  const found = candidates(bars, analyzeStructure(bars.slice(0, n)).swings, n);
  return found.map(({ shape, detectedAt }, k) => {
    const next = found[k + 1]?.detectedAt;
    const stopAt = Math.min(n - 1, next !== undefined ? next - 1 : n - 1);
    const life = evolve(shape, bars, detectedAt, stopAt, contextAt(bars, detectedAt).atr);
    const isReplaced = life.status === "forming" && next !== undefined;
    return {
      ...shape, id: `${shape.kind}@${shape.startIdx}-${shape.lastPivotIdx}`, detectedAt, events: life.events, target: life.target,
      status: isReplaced ? "replaced" : life.status, endIdx: life.endIdx,
    };
  });
}
