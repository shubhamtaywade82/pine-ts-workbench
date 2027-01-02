import type { SimulationState } from "./terminal-simulation";
import { computeKeyLevels, type KeyLevel } from "./terminal-key-levels";
import { bookBalance, type MarketContext } from "./terminal-market-context";
import { collectSignals } from "./terminal-signal-stats";
import { costBpsForScope } from "./terminal-costs";
import { planMetrics, planWarnings, type TradePlan } from "./terminal-trade-plan";
import { alignmentOf } from "./terminal-context-badge";
import { fmtTf, tickDecimals } from "./terminal-formatters";
import { describePerp } from "./terminal-derivs";
import { flowReadAiFacts } from "./terminal-flowread";
import type { MtfRow } from "./use-multi-timeframe-bias";

const RECENT_SIGNAL_BARS = 12;
const LEVELS_PER_SIDE = 4;
const ACCOUNT_FOR_PLAN = 1000;
const RISK_FOR_PLAN = 0.01;

export interface AiSnapshot {
  /** Perpetuals: funding, basis and positioning in one sentence. */
  perp?: string;
  /** Plain sentences computed from the numbers below; the model rephrases these rather than reasoning from raw values. */
  facts: string[];
  symbol: string;
  timeframe: string;
  price: number;
  bias?: { label: string; score: number; factorsAgreeing: string; location?: string; factors: { name: string; score: number; note: string }[] };
  multiTimeframe: { interval: string; bias: string }[];
  alignment: string;
  atr: number;
  levelsAbove: { label: string; price: number; distancePct: number; distanceAtr: number; structural: boolean }[];
  levelsBelow: { label: string; price: number; distancePct: number; distanceAtr: number; structural: boolean }[];
  nearbyBook: { bidsPct: number };
  recentSignals: { name: string; direction: "long" | "short"; barsAgo: number }[];
  planWarnings: string[];
  plan?: TradePlan & { riskPct: number; rewardPct: number; rr: number; rrAfterFees: number };
}

interface SnapshotInput {
  symbol: string;
  state: SimulationState;
  price: number;
  context?: MarketContext;
  mtf: MtfRow[];
  /** A sentence describing the autonomous trigger that prompted this read, with its track record. */
  trigger?: string;
}

const round = (value: number, places: number): number => Number(value.toFixed(places));

const levelOf = (l: KeyLevel, decimals: number): AiSnapshot["levelsAbove"][number] => ({
  label: l.label, price: round(l.price, decimals), distancePct: round(l.distPct, 2), distanceAtr: round(l.distAtr, 1), structural: l.isStructural,
});

function planOf(plan: TradePlan | undefined, decimals: number, costBps: number): AiSnapshot["plan"] {
  if (!plan) return undefined;
  const m = planMetrics(plan, ACCOUNT_FOR_PLAN, RISK_FOR_PLAN, costBps);
  if (!m.isValid) return undefined;
  return {
    side: plan.side, entry: round(plan.entry, decimals), stop: round(plan.stop, decimals), target: round(plan.target, decimals),
    riskPct: round(m.riskPct, 2), rewardPct: round(m.rewardPct, 2), rr: round(m.rr, 2), rrAfterFees: round(m.netRr, 2),
  };
}

const signed = (value: number, places: number): string => `${value >= 0 ? "+" : ""}${value.toFixed(places)}`;

function describeLevel(l: AiSnapshot["levelsAbove"][number] | undefined, side: "above" | "below"): string {
  return l ? `Nearest level ${side} price: ${l.label} ${l.price} (${signed(l.distancePct, 2)}%, ${Math.abs(l.distanceAtr)} ATR${l.structural ? ", structural" : ""}).` : `No listed level ${side} price.`;
}

function describeTimeframes(mtf: AiSnapshot["multiTimeframe"]): string {
  const groups = new Map<string, string[]>();
  for (const r of mtf) groups.set(r.bias, [...(groups.get(r.bias) ?? []), r.interval]);
  return `Timeframes: ${[...groups].map(([bias, intervals]) => `${bias.toLowerCase()} on ${intervals.join(", ")}`).join("; ")}.`;
}

/** Where the stop sits relative to the nearest structural level on its side, so the model need not work it out. */
function describeStop(plan: NonNullable<AiSnapshot["plan"]>, levels: AiSnapshot["levelsAbove"], atr: number): string {
  const sign = plan.side === "long" ? -1 : 1;
  const beyond = levels.filter((l) => l.structural && sign * (l.price - plan.entry) > 0)
    .sort((a, b) => Math.abs(a.price - plan.stop) - Math.abs(b.price - plan.stop))[0];
  if (!beyond) return "No structural level is listed on the stop side.";
  const gapAtr = atr > 0 ? Math.abs(plan.stop - beyond.price) / atr : 0;
  const isBeyond = sign * (plan.stop - beyond.price) > 0;
  return `Stop ${plan.stop} is ${gapAtr.toFixed(1)} ATR ${isBeyond ? "past" : "inside"} ${beyond.label} ${beyond.price}.`;
}

function factsOf(s: Omit<AiSnapshot, "facts">): string[] {
  const facts: string[] = [];
  if (s.bias) facts.push(`Overall bias ${s.bias.label} (${s.bias.factorsAgreeing} factors agree, score ${signed(s.bias.score, 2)})${s.bias.location ? `; price is in the ${s.bias.location} of its range` : ""}.`);
  facts.push(describeTimeframes(s.multiTimeframe), `Alignment: ${s.alignment}.`);
  facts.push(describeLevel(s.levelsAbove[0], "above"), describeLevel(s.levelsBelow[0], "below"));
  facts.push(`Nearby resting size is ${s.nearbyBook.bidsPct}% bids.`);
  if (s.perp) facts.push(s.perp);
  facts.push(s.recentSignals.length ? `Signals in the last 12 bars: ${s.recentSignals.map((x) => `${x.name} ${x.direction} ${x.barsAgo} bars ago`).join(", ")}.` : "No signals in the last 12 bars.");
  if (s.plan) {
    const stopSideLevels = s.plan.side === "long" ? s.levelsBelow : s.levelsAbove;
    facts.push(...s.planWarnings.map((w) => `Plan warning: ${w}`));
    facts.push(`Plan: ${s.plan.side} entry ${s.plan.entry}, stop ${s.plan.stop}, target ${s.plan.target}; reward-to-risk ${s.plan.rr} (${s.plan.rrAfterFees} after fees).`, describeStop(s.plan, stopSideLevels, s.atr));
  }
  return facts;
}

/** A compact, numbers-only picture of the chart for a language model. Everything the model may cite is in here. */
export function buildAiSnapshot({ symbol, state, price, context, mtf, trigger }: SnapshotInput): AiSnapshot {
  const decimals = tickDecimals(state.tick);
  const count = Math.floor(state.playhead);
  const costBps = costBpsForScope(symbol);
  const levels = computeKeyLevels(state, count, price);
  const { bids, asks } = bookBalance(state.book, state.tick, price);
  const snapshot: Omit<AiSnapshot, "facts"> = {
    perp: describePerp(state.perp),
    symbol,
    timeframe: fmtTf(state.tf),
    price: round(price, decimals),
    bias: context && {
      label: context.bias, score: round(context.score, 2), factorsAgreeing: `${context.agree}/${context.total}`, location: context.location,
      factors: context.factors.map((f) => ({ name: f.name, score: round(f.score, 2), note: f.note })),
    },
    multiTimeframe: mtf.map((r) => ({ interval: r.interval, bias: r.bias ?? "unknown" })),
    alignment: alignmentOf(mtf).label,
    atr: round(levels.atr, decimals),
    levelsAbove: levels.above.slice(0, LEVELS_PER_SIDE).map((l) => levelOf(l, decimals)),
    levelsBelow: levels.below.slice(0, LEVELS_PER_SIDE).map((l) => levelOf(l, decimals)),
    nearbyBook: { bidsPct: bids + asks > 0 ? Math.round((bids / (bids + asks)) * 100) : 50 },
    recentSignals: collectSignals(state.bars, count, false, costBps)
      .filter((s) => s.idx >= count - RECENT_SIGNAL_BARS)
      .map((s) => ({ name: s.name, direction: s.dir === 1 ? ("long" as const) : ("short" as const), barsAgo: count - 1 - s.idx }))
      .sort((a, b) => a.barsAgo - b.barsAgo),
    planWarnings: state.plan ? planWarnings({ plan: state.plan, metrics: planMetrics(state.plan, ACCOUNT_FOR_PLAN, RISK_FOR_PLAN, costBps), levels, context, mtf, riskPercent: RISK_FOR_PLAN * 100, funding: state.perp?.funding }) : [],
    plan: planOf(state.plan, decimals, costBps),
  };
  return { facts: [...(trigger ? [trigger] : []), ...factsOf(snapshot), ...flowReadAiFacts(state.flowRead)], ...snapshot };
}
