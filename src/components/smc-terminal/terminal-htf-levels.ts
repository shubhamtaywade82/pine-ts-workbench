import type { Bar } from "./terminal-types";
import { analyzeStructure } from "./terminal-smc";
import { computeAllFvgZones } from "./terminal-simulation";

/** A higher-timeframe price level or zone drawn as reference on a 1s/1m chart. `lo === hi` for a single line. */
export interface HtfLevel {
  label: string;
  lo: number;
  hi: number;
  /** 1 support-like (bullish), -1 resistance-like (bearish), 0 either. */
  dir: 1 | -1 | 0;
}

// Same reach as focus mode, measured in the higher timeframe's own ATR.
const MAX_LEVEL_ATR = 3;
const ATR_LEN = 14;

function atrOf(bars: Bar[]): number {
  const from = Math.max(1, bars.length - ATR_LEN);
  let total = 0;
  for (let i = from; i < bars.length; i++) total += Math.max(bars[i].h, bars[i - 1].c) - Math.min(bars[i].l, bars[i - 1].c);
  return bars.length > from ? total / (bars.length - from) : 0;
}

/**
 * Untouched FVGs, active order blocks, the latest structure break and the latest swing high and low of closed
 * higher-timeframe bars, keeping only those within 3 of that timeframe's ATR of its last close.
 */
export function htfLevels(closed: Bar[], name: string, tick: number): HtfLevel[] {
  if (closed.length < ATR_LEN + 2) return [];
  const close = closed[closed.length - 1].c;
  const reach = atrOf(closed) * MAX_LEVEL_ATR;
  const smc = analyzeStructure(closed);
  const levels: HtfLevel[] = [];
  for (const z of computeAllFvgZones(closed, tick)) {
    if (z.filled === null) levels.push({ label: `${name} FVG`, lo: z.lo, hi: z.hi, dir: z.side === "bull" ? 1 : -1 });
  }
  for (const b of smc.blocks) {
    if (!b.isMitigated && b.end === undefined) levels.push({ label: `${name} OB${b.dir === "bull" ? "+" : "-"}`, lo: b.lo, hi: b.hi, dir: b.dir === "bull" ? 1 : -1 });
  }
  const brk = smc.breaks[smc.breaks.length - 1];
  if (brk) levels.push({ label: `${name} ${brk.kind}`, lo: brk.level, hi: brk.level, dir: brk.dir === "bull" ? 1 : -1 });
  for (const kind of ["high", "low"] as const) {
    const swing = [...smc.swings].reverse().find((s) => s.kind === kind);
    if (swing) levels.push({ label: `${name} SWING ${kind === "high" ? "H" : "L"}`, lo: swing.price, hi: swing.price, dir: kind === "high" ? -1 : 1 });
  }
  return levels.filter((l) => l.lo - close <= reach && close - l.hi <= reach);
}
