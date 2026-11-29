import type { Bar } from "./terminal-types";
import { analyzeStructure, SWING_LEN } from "./terminal-smc";

const SURGE_WINDOW = 50;
// A one-bar change this many standard deviations from normal is a burst of positions opening or closing.
const SURGE_SIGMAS = 3;
const DIVERGENCE_MAX_BARS = 60;

export interface OiSignal {
  name: "OI SURGE" | "OI FLUSH" | "OI DIV";
  dir: 1 | -1;
  /** Bar on whose close the signal became known. */
  idx: number;
}

const hasOi = (b: Bar | undefined): b is Bar & { oi: number } => b !== undefined && b.oi !== undefined && Number.isFinite(b.oi);

function surgeAt(bars: Bar[], i: number): OiSignal | undefined {
  const changes: number[] = [];
  for (let k = Math.max(1, i - SURGE_WINDOW); k < i; k++) if (hasOi(bars[k]) && hasOi(bars[k - 1])) changes.push(bars[k].oi! - bars[k - 1].oi!);
  if (changes.length < SURGE_WINDOW / 2 || !hasOi(bars[i]) || !hasOi(bars[i - 1])) return undefined;
  const mean = changes.reduce((s, v) => s + v, 0) / changes.length;
  const sd = Math.sqrt(changes.reduce((s, v) => s + (v - mean) ** 2, 0) / changes.length);
  const z = sd > 0 ? (bars[i].oi! - bars[i - 1].oi! - mean) / sd : 0;
  if (Math.abs(z) < SURGE_SIGMAS) return undefined;
  const priceDir: 1 | -1 = bars[i].c >= bars[i].o ? 1 : -1;
  // New positions pile in the bar's direction; a flush (positions vanishing) is usually forced exits against it.
  return z > 0 ? { name: "OI SURGE", dir: priceDir, idx: i } : { name: "OI FLUSH", dir: priceDir === 1 ? -1 : 1, idx: i };
}

/**
 * A new swing extreme that open interest does not confirm: a higher high on falling OI is a rally without new longs
 * (bearish read); a lower low on falling OI is sellers closing rather than pressing (bullish read). Stamped when the
 * second swing is confirmed.
 */
function divergences(bars: Bar[], count: number): OiSignal[] {
  const found: OiSignal[] = [];
  const swings = analyzeStructure(bars.slice(0, count)).swings;
  for (const kind of ["high", "low"] as const) {
    const pivots = swings.filter((s) => s.kind === kind);
    for (let k = 1; k < pivots.length; k++) {
      const [a, b] = [pivots[k - 1], pivots[k]];
      const known = b.idx + SWING_LEN;
      if (known >= count || b.idx - a.idx > DIVERGENCE_MAX_BARS || !hasOi(bars[a.idx]) || !hasOi(bars[b.idx])) continue;
      const oiFell = bars[b.idx].oi! < bars[a.idx].oi!;
      const newExtreme = kind === "high" ? b.price > a.price : b.price < a.price;
      if (newExtreme && oiFell) found.push({ name: "OI DIV", dir: kind === "high" ? -1 : 1, idx: known });
    }
  }
  return found;
}

/** Open-interest signals over the first `count` closed bars. Empty when the bars carry no open interest (spot, or below 5m). */
export function detectOiSignals(bars: Bar[], count: number): OiSignal[] {
  const n = Math.min(count, bars.length);
  if (!bars.slice(0, n).some(hasOi)) return [];
  const surges: OiSignal[] = [];
  for (let i = 1; i < n; i++) {
    const s = surgeAt(bars, i);
    if (s) surges.push(s);
  }
  return [...surges, ...divergences(bars, n)].sort((x, y) => x.idx - y.idx);
}
