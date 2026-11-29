import type { CandidateSetup, MarketDecisionSnapshot, SnapshotWall } from "@/lib/decision-intelligence/snapshot";
import type { DecisionEvaluationResult } from "@/lib/decision-intelligence/tev1";
import type { SimulationState } from "./terminal-simulation";
import type { MarketContext } from "./terminal-market-context";
import type { TradePlan } from "./terminal-trade-plan";
import { fmtTf } from "./terminal-formatters";

const ATR_BARS = 14;
// Same volatility bands the decision model was trained with (average range as % of price).
const LOW_VOL_PCT = 0.2;
const HIGH_VOL_PCT = 1.2;
const SCORE_DEADBAND = 0.1;

interface Tev1Input {
  symbol: string;
  state: SimulationState;
  /** Closed bars; the last one is what the read is about. */
  count: number;
  context?: MarketContext;
  isLive: boolean;
}

function volatilityOf(state: SimulationState, count: number): "LOW" | "NORMAL" | "HIGH" {
  const recent = state.bars.slice(Math.max(0, count - ATR_BARS), count);
  if (recent.length === 0) return "NORMAL";
  const pct = recent.reduce((s, b) => s + ((b.h - b.l) / b.c) * 100, 0) / recent.length;
  return pct < LOW_VOL_PCT ? "LOW" : pct > HIGH_VOL_PCT ? "HIGH" : "NORMAL";
}

/** Nearest resting wall on each side of price, as the model expects: price, notional, how long it has been there. */
function nearestWalls(state: SimulationState, count: number, price: number): { bid?: SnapshotWall; ask?: SnapshotWall } {
  const walls = state.bigsSnap[Math.min(count, state.bigsSnap.length - 1)] ?? [];
  const nowT = state.bars[count - 1]?.t ?? 0;
  const pick = (side: "bid" | "ask"): SnapshotWall | undefined => {
    const own = walls.filter((w) => w.side === side).sort((a, b) => Math.abs(a.idx * state.tick - price) - Math.abs(b.idx * state.tick - price))[0];
    if (!own) return undefined;
    const wallPrice = own.idx * state.tick;
    const bornT = own.inherited ? nowT : state.bars[own.born]?.t ?? nowT;
    return { price: wallPrice, notional: own.size * wallPrice, status: "holding", observedDurationMs: Math.max(0, nowT - bornT) };
  };
  return { bid: pick("bid"), ask: pick("ask") };
}

export function candidateOf(plan: TradePlan): CandidateSetup {
  const risk = Math.abs(plan.entry - plan.stop);
  return {
    side: plan.side === "long" ? "LONG" : "SHORT", entry: plan.entry, stopLoss: plan.stop, takeProfit: plan.target,
    riskReward: risk > 0 ? Math.abs(plan.target - plan.entry) / risk : 0,
  };
}

/** The decision model's input, built from the terminal's own reads rather than a raw 5-bar trend. */
export function buildTev1Snapshot({ symbol, state, count, context, isLive }: Tev1Input, candidate?: CandidateSetup): MarketDecisionSnapshot {
  const last = state.bars[count - 1];
  const price = last?.c ?? 0;
  const bestBid = Math.floor(price / state.tick) * state.tick;
  const walls = nearestWalls(state, count, price);
  const score = context?.score ?? 0;
  const trend = context?.bias === "BULLISH" ? "BULLISH" : context?.bias === "BEARISH" ? "BEARISH" : "SIDEWAYS";
  const missing = [...(context ? [] : ["technicals"]), ...(walls.bid || walls.ask ? [] : ["orderBookWalls"])];
  return {
    metadata: { symbol, timeframe: fmtTf(state.tf), timestamp: Math.floor((last?.t ?? 0) / 1000) },
    marketRegime: {
      trend, volatility: volatilityOf(state, count), summaryScore: Number(score.toFixed(2)),
      summaryAction: score > SCORE_DEADBAND ? "BUY" : score < -SCORE_DEADBAND ? "SELL" : "NEUTRAL",
    },
    orderFlow: { bestBid, bestAsk: bestBid + state.tick, bidWall: walls.bid, askWall: walls.ask, coverageValid: true, feedStatus: isLive ? "LIVE" : "STALE" },
    candidate,
    dataQuality: { allBarsClosed: true, feedHealthy: isLive, missingFields: missing },
  };
}

export interface Tev1Read {
  decision?: string;
  decisionConfidence?: number;
  regime?: string;
  regimeConfidence?: number;
  mtf?: number;
  weakness?: string;
  latencyMs: number;
  error?: string;
}

export function readOf(result: DecisionEvaluationResult): Tev1Read {
  const a = result.answers;
  return {
    decision: a.tradeDecision?.choice, decisionConfidence: a.tradeDecision?.confidence,
    regime: a.marketRegime?.choice, regimeConfidence: a.marketRegime?.confidence,
    mtf: a.mtfAlignment?.noul, weakness: a.primaryWeakness?.choice, latencyMs: result.latencyMs,
    error: result.ok ? undefined : result.error ?? "evaluation failed",
  };
}

export async function requestTev1(snapshot: MarketDecisionSnapshot, signal?: AbortSignal): Promise<Tev1Read> {
  const res = await fetch("/api/ai/decisions", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ snapshot, model: "tev1:0.8b", useMicroState: true }), signal,
  });
  if (!res.ok) return { latencyMs: 0, error: `HTTP ${res.status}` };
  return readOf((await res.json()) as DecisionEvaluationResult);
}
