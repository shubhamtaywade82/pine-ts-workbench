import type { Bar } from "./terminal-types";
import type { SimulationState } from "./terminal-simulation";
import { analyzeSmc } from "./terminal-smc";
import type { TradePlan } from "./terminal-trade-plan";

export interface KeyLevel {
  label: string;
  price: number;
  /** Structural levels (swings, blocks, pools, daily) are where stops and targets belong; walls and gaps are context. */
  isStructural: boolean;
  distPct: number;
  distAtr: number;
}

export interface KeyLevels {
  atr: number;
  above: KeyLevel[];
  below: KeyLevel[];
}

const ATR_BARS = 14;
const MAX_PER_SIDE = 5;
// Walls and gaps are context only while near; a round-number wall 25 ATR away is not a level to trade around.
const MAX_CONTEXT_ATR = 8;
// Levels this close together (in ATR) are one level for decision purposes.
const MERGE_ATR = 0.1;
const STOP_BUFFER_ATR = 0.25;
const MIN_STOP_ATR = 0.5;
const MIN_TARGET_ATR = 1;
const FALLBACK_STOP_ATR = 1.5;
const FALLBACK_REWARD_RISK = 2;

const averageRange = (bars: Bar[], count: number): number => {
  const from = Math.max(0, count - ATR_BARS);
  let total = 0;
  for (let i = from; i < count; i++) total += bars[i].h - bars[i].l;
  return count > from ? total / (count - from) : 0;
};

type Candidate = { label: string; price: number; isStructural: boolean };

function candidatesOf(state: SimulationState, count: number, price: number): Candidate[] {
  const smc = analyzeSmc(state.bars, count);
  const found: Candidate[] = [];
  for (const s of smc.swings) found.push({ label: `Swing ${s.kind}${s.label ? ` ${s.label}` : ""}`, price: s.price, isStructural: true });
  for (const p of smc.pools) found.push({ label: p.kind, price: p.price, isStructural: true });
  for (const b of smc.blocks) {
    if (price >= b.lo && price <= b.hi) continue;
    found.push({ label: `${b.dir === "bull" ? "Bull" : "Bear"} OB`, price: price > b.hi ? b.hi : b.lo, isStructural: true });
  }
  if (smc.daily) found.push({ label: "PDH", price: smc.daily.pdh, isStructural: true }, { label: "PDL", price: smc.daily.pdl, isStructural: true });
  if (smc.range) found.push({ label: "Equilibrium", price: smc.range.mid, isStructural: false });
  for (const z of state.zones) {
    if (z.filled !== null && z.filled <= count) continue;
    found.push({ label: `${z.side === "bull" ? "Bull" : "Bear"} FVG`, price: price > z.hi ? z.hi : price < z.lo ? z.lo : price, isStructural: false });
  }
  for (const w of state.bigsSnap[Math.min(count, state.bigsSnap.length - 1)] ?? []) {
    found.push({ label: `${w.side === "bid" ? "Bid" : "Ask"} wall`, price: w.idx * state.tick, isStructural: false });
  }
  return found.filter((c) => Number.isFinite(c.price) && c.price !== price);
}

/** The nearest levels above and below `price`, with distances in % and ATR, nearest first. */
export function computeKeyLevels(state: SimulationState, count: number, price: number): KeyLevels {
  const atr = averageRange(state.bars, count);
  const withDistance = candidatesOf(state, count, price).map((c): KeyLevel => ({
    ...c, distPct: ((c.price - price) / price) * 100, distAtr: atr > 0 ? (c.price - price) / atr : 0,
  })).filter((l) => l.isStructural || Math.abs(l.distAtr) <= MAX_CONTEXT_ATR);
  const side = (sign: 1 | -1): KeyLevel[] => {
    const kept: KeyLevel[] = [];
    for (const level of withDistance.filter((l) => Math.sign(l.distAtr) === sign).sort((a, b) => Math.abs(a.distAtr) - Math.abs(b.distAtr))) {
      const last = kept[kept.length - 1];
      if (!last || Math.abs(level.distAtr - last.distAtr) >= MERGE_ATR) kept.push(level);
    }
    return kept.slice(0, MAX_PER_SIDE);
  };
  return { atr, above: side(1), below: side(-1) };
}

/** A starting plan: stop just beyond the nearest structural level, target at the next one far enough away to be worth it. */
export function suggestPlan(side: "long" | "short", price: number, levels: KeyLevels): TradePlan {
  const sign = side === "long" ? 1 : -1;
  const against = (side === "long" ? levels.below : levels.above).filter((l) => l.isStructural && Math.abs(l.distAtr) >= MIN_STOP_ATR);
  const toward = (side === "long" ? levels.above : levels.below).filter((l) => l.isStructural && Math.abs(l.distAtr) >= MIN_TARGET_ATR);
  const stop = against[0] ? against[0].price - sign * levels.atr * STOP_BUFFER_ATR : price - sign * levels.atr * FALLBACK_STOP_ATR;
  const target = toward[0] ? toward[0].price : price + sign * Math.abs(price - stop) * FALLBACK_REWARD_RISK;
  return { side, entry: price, stop, target };
}
