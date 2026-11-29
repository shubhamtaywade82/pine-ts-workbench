import type { Bar } from "./terminal-types";
import { CANDLE_PATTERNS, type CandlePattern, type PatternDir } from "./terminal-candle-patterns";
import { MIN_HISTORY, contextAt, type CandleContext } from "./terminal-candle-anatomy";

export interface CandleDetection {
  id: string;
  name: string;
  dir: PatternDir;
  startIdx: number;
  endIdx: number;
  status: "forming" | "confirmed";
  /** The measured reason, e.g. "LOWER WICK 5.2x BODY". */
  note?: string;
  /** Other patterns the same candle also completes, e.g. a hammer that is also the second half of a harami. */
  also: string[];
}

const PRIORITY: Record<number, number> = { 3: 3, 2: 2, 1: 1 };

interface Hit { pattern: CandlePattern; note?: string }

function hitsAt(bars: Bar[], i: number, ctx: CandleContext): Hit[] {
  const hits: Hit[] = [];
  for (const pattern of CANDLE_PATTERNS) {
    if (i - pattern.bars + 1 < 0) continue;
    const result = pattern.test(bars, i, ctx);
    if (result) hits.push({ pattern, note: typeof result === "string" ? result : undefined });
  }
  // The most complete formation leads; a directional read beats a neutral one of the same length.
  return hits.sort((x, y) => PRIORITY[y.pattern.bars] - PRIORITY[x.pattern.bars] || Number(y.pattern.dir !== "neutral") - Number(x.pattern.dir !== "neutral"));
}

function toDetection(hits: Hit[], i: number, status: CandleDetection["status"]): CandleDetection {
  const [{ pattern, note }, ...rest] = hits;
  return { id: `${pattern.id}@${i}`, name: pattern.name, dir: pattern.dir, startIdx: i - pattern.bars + 1, endIdx: i, status, note, also: rest.map((h) => h.pattern.name) };
}

/**
 * One named pattern per closed candle (the most complete one wins: three-bar over two-bar over single), judged only on
 * bars up to and including that candle. Running it on more bars never changes an earlier result.
 */
export function detectCandles(bars: Bar[], count: number): CandleDetection[] {
  const found: CandleDetection[] = [];
  for (let i = MIN_HISTORY; i < Math.min(count, bars.length); i++) {
    const hits = hitsAt(bars, i, contextAt(bars, i));
    if (hits.length) found.push(toDetection(hits, i, "confirmed"));
  }
  return found;
}

/** The pattern the still-forming candle would make if it closed now. Provisional: it can vanish before the close. */
export function detectForming(bars: Bar[], formingIdx: number): CandleDetection | undefined {
  if (formingIdx < MIN_HISTORY || formingIdx >= bars.length) return undefined;
  const hits = hitsAt(bars, formingIdx, contextAt(bars, formingIdx));
  return hits.length ? toDetection(hits, formingIdx, "forming") : undefined;
}
