import { SPOT_ROUND_TRIP_COST_BPS } from "./terminal-costs";
import type { KeyLevels } from "./terminal-key-levels";
import type { MarketContext } from "./terminal-market-context";
import type { MtfRow } from "./use-multi-timeframe-bias";
import { alignmentOf } from "./terminal-context-badge";
import { CROWDED_FUNDING } from "./terminal-derivs";

export interface TradePlan {
  side: "long" | "short";
  entry: number;
  stop: number;
  target: number;
}

export interface PlanMetrics {
  isValid: boolean;
  /** Why the plan is not usable, e.g. a stop on the wrong side of the entry. */
  problem?: string;
  riskPct: number;
  rewardPct: number;
  /** Reward over risk before costs. */
  rr: number;
  /** Reward over risk after round-trip fees, which also widen the loss. */
  netRr: number;
  units: number;
  notional: number;
  riskAmount: number;
  feeAmount: number;
}

const BPS = 10_000;
const EMPTY: Omit<PlanMetrics, "isValid" | "problem"> = { riskPct: 0, rewardPct: 0, rr: 0, netRr: 0, units: 0, notional: 0, riskAmount: 0, feeAmount: 0 };

/** Position size and reward-to-risk for a plan, sizing the position so a stop-out loses `riskFraction` of the account. */
export function planMetrics(plan: TradePlan, accountSize: number, riskFraction: number, feeBps: number = SPOT_ROUND_TRIP_COST_BPS): PlanMetrics {
  const sign = plan.side === "long" ? 1 : -1;
  const riskPerUnit = sign * (plan.entry - plan.stop);
  const rewardPerUnit = sign * (plan.target - plan.entry);
  if (![plan.entry, plan.stop, plan.target].every((p) => p > 0)) return { ...EMPTY, isValid: false, problem: "Enter all three prices." };
  if (riskPerUnit <= 0) return { ...EMPTY, isValid: false, problem: plan.side === "long" ? "Stop must be below entry." : "Stop must be above entry." };
  if (rewardPerUnit <= 0) return { ...EMPTY, isValid: false, problem: plan.side === "long" ? "Target must be above entry." : "Target must be below entry." };
  const riskAmount = accountSize * riskFraction;
  const units = riskAmount / riskPerUnit;
  const notional = units * plan.entry;
  const feeAmount = (notional * feeBps) / BPS;
  return {
    isValid: true, riskPct: (riskPerUnit / plan.entry) * 100, rewardPct: (rewardPerUnit / plan.entry) * 100,
    rr: rewardPerUnit / riskPerUnit, netRr: (rewardPerUnit * units - feeAmount) / (riskAmount + feeAmount),
    units, notional, riskAmount, feeAmount,
  };
}

const MIN_STOP_ATR = 0.5;
const MAX_RISK_PCT = 2;

interface WarningInput {
  plan: TradePlan;
  metrics: PlanMetrics;
  levels: KeyLevels;
  context?: MarketContext;
  mtf: MtfRow[];
  riskPercent: number;
  /** Perpetuals: current funding rate per period. */
  funding?: number;
}

const isBetween = (price: number, a: number, b: number): boolean => price > Math.min(a, b) && price < Math.max(a, b);

/** Conflicts between a plan and what the chart shows. Each one is a fact to weigh, never a signal to skip the trade. */
export function planWarnings({ plan, metrics, levels, context, mtf, riskPercent, funding }: WarningInput): string[] {
  if (!metrics.isValid) return [];
  const warnings: string[] = [];
  const stopAtr = levels.atr > 0 ? Math.abs(plan.entry - plan.stop) / levels.atr : 0;
  if (metrics.netRr < 1) warnings.push(`Reward-to-risk is ${metrics.netRr.toFixed(2)} after fees: it must win more than ${(100 / (1 + metrics.netRr)).toFixed(0)}% of the time to break even.`);
  if (stopAtr > 0 && stopAtr < MIN_STOP_ATR) warnings.push(`The stop is only ${stopAtr.toFixed(1)} ATR from entry, inside normal noise.`);
  const all = [...levels.above, ...levels.below];
  const wall = all.find((l) => l.label.endsWith("wall") && isBetween(l.price, plan.entry, plan.stop));
  if (wall) warnings.push(`${wall.label} at ${wall.price.toFixed(2)} sits between entry and stop; walls can be pulled.`);
  const blocker = all.find((l) => l.isStructural && isBetween(l.price, plan.entry, plan.target) && Math.abs(l.price - plan.target) > levels.atr * 0.1);
  if (blocker) warnings.push(`${blocker.label} at ${blocker.price.toFixed(2)} lies before the target; price may stall there.`);
  const against = plan.side === "long" ? "BEARISH" : "BULLISH";
  if (context?.bias === against) warnings.push(`This ${plan.side} is against the chart's own ${against} read.`);
  const alignment = alignmentOf(mtf);
  if (alignment.label.startsWith(plan.side === "long" ? "ALIGNED ▼" : "ALIGNED ▲")) warnings.push(`Higher timeframes are ${alignment.label.toLowerCase()}, the opposite way.`);
  const isCrowdedSide = funding !== undefined && (plan.side === "long" ? funding >= CROWDED_FUNDING : funding <= -CROWDED_FUNDING);
  if (isCrowdedSide) warnings.push(`Funding is ${(funding! * 100).toFixed(4)}%: ${plan.side}s are crowded and pay to hold every period.`);
  if (riskPercent > MAX_RISK_PCT) warnings.push(`Risking ${riskPercent}% of the account on one trade is above the usual 1–2% guide.`);
  return warnings;
}
