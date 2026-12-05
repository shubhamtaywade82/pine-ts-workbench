/**
 * FlowRead Strategy Engine (v1.0): Combines Layer 1 (VP + Order Flow + Perp OI/Funding)
 * and Layer 2 (Crypto Options GEX/DEX/Charm/Vanna) into the 3-Step Checklist,
 * CVD x Gamma Decision Matrix, 6-Factor Crash Risk Filter, and Risk-First Trade Plan.
 */

import type { CryptoOptionsPositioning, GammaRegime } from "./crypto-options";
import {
  analyzeOrderFlowSeries,
  computeSessionVolumeProfile,
  computeVolumeProfile,
  normalizeFlowBars,
  type FlowBar,
  type OrderFlowSeries,
  type RawOhlcvBar,
  type VolumeProfileResult,
} from "./flowread-profile";

export type FlowReadMode = "OPTIONS_ENHANCED" | "FUTURES_ONLY";
export type ContextBias = "BULLISH" | "BEARISH" | "RANGE" | "NO_TRADE";
export type VaPosition = "ABOVE_VAH" | "INSIDE_VA" | "BELOW_VAL";
export type LocationZone = "SUPPORT" | "RESISTANCE" | "BREAKOUT_ZONE" | "NO_TRADE";
export type ConfirmationSignal = "LONG_TRIGGER" | "SHORT_TRIGGER" | "WAIT";
export type CrashRiskLevel = "LOW" | "ELEVATED" | "HIGH" | "EXTREME";
export type MonitorAction = "HOLD" | "REDUCE" | "EXIT" | "TRAIL";

export interface FlowReadInput {
  readonly bars: readonly RawOhlcvBar[];
  readonly price?: number;
  readonly funding?: number;
  readonly basisBps?: number;
  readonly oiQuadrant?: string;
  readonly oiChangePct?: number;
  readonly bookImbalance?: number;
  readonly thinBookDepth?: boolean;
  readonly options?: CryptoOptionsPositioning;
  readonly activeSide?: "long" | "short";
}

export interface CrashFactor {
  readonly id: string;
  readonly label: string;
  readonly triggered: boolean;
  readonly available: boolean;
}

export interface FlowReadPlan {
  readonly side: "long" | "short";
  readonly entry: number;
  readonly stop: number;
  readonly target: number;
  readonly rr: number;
  readonly note: string;
}

export interface FlowReadSnapshot {
  readonly mode: FlowReadMode;
  readonly price: number;
  readonly atr: number;
  readonly vwap: number;
  readonly sessionVp?: VolumeProfileResult;
  readonly rollingVp?: VolumeProfileResult;
  readonly orderFlow: OrderFlowSeries;
  readonly options?: CryptoOptionsPositioning;
  readonly context: {
    readonly bias: ContextBias;
    readonly vaPosition: VaPosition;
    readonly gammaRegime: GammaRegime;
    readonly reasons: readonly string[];
  };
  readonly location: {
    readonly zone: LocationZone;
    readonly atLvn: boolean;
    readonly nearLevel?: { readonly label: string; readonly price: number; readonly distAtr: number };
    readonly reasons: readonly string[];
  };
  readonly confirmation: {
    readonly signal: ConfirmationSignal;
    readonly matrixRule: string;
    readonly pattern: "ABSORPTION" | "EXHAUSTION" | "CVD_DIVERGENCE" | "BREAKOUT_CVD" | "NONE";
    readonly reasons: readonly string[];
  };
  readonly crashRisk: {
    readonly score: number;
    readonly maxScore: number;
    readonly level: CrashRiskLevel;
    readonly factors: readonly CrashFactor[];
    readonly cryptoAccelerators: readonly string[];
  };
  readonly plan?: FlowReadPlan;
  readonly monitor?: { readonly action: MonitorAction; readonly reason: string };
}

const DAY_MS = 86_400_000;
const ATR_BARS = 14;
const RECENT_MARK_BARS = 3;
const NEAR_ATR = 1.5;

function computeAtr(bars: readonly FlowBar[]): number {
  const slice = bars.slice(-ATR_BARS);
  if (slice.length === 0) return 0;
  return slice.reduce((sum, b) => sum + (b.h - b.l), 0) / slice.length;
}

function computeSessionVwap(bars: readonly FlowBar[]): number {
  if (bars.length === 0) return 0;
  const latestDay = Math.floor(bars[bars.length - 1]!.t / DAY_MS);
  let pv = 0;
  let vol = 0;
  for (const b of bars) {
    if (Math.floor(b.t / DAY_MS) !== latestDay) continue;
    pv += ((b.h + b.l + b.c) / 3) * b.v;
    vol += b.v;
  }
  return vol > 0 ? pv / vol : bars[bars.length - 1]!.c;
}

function evalContext(
  price: number,
  vp: VolumeProfileResult | undefined,
  flow: OrderFlowSeries,
  input: FlowReadInput,
): FlowReadSnapshot["context"] {
  const gammaRegime: GammaRegime = input.options?.optionsAvailable ? input.options.regime : "UNAVAILABLE";
  const vaPosition: VaPosition = !vp ? "INSIDE_VA" : price > vp.vah ? "ABOVE_VAH" : price < vp.val ? "BELOW_VAL" : "INSIDE_VA";
  const reasons: string[] = [`VA: ${vaPosition}`];
  let score = vaPosition === "ABOVE_VAH" ? 1 : vaPosition === "BELOW_VAL" ? -1 : 0;
  if (flow.lastCvdSlope > 0) score += 1;
  else if (flow.lastCvdSlope < 0) score -= 1;
  if (input.oiQuadrant === "LONGS OPENING" || input.oiQuadrant === "SHORT COVERING") score += 1;
  else if (input.oiQuadrant === "SHORTS OPENING" || input.oiQuadrant === "LONGS CLOSING") score -= 1;
  if (gammaRegime !== "UNAVAILABLE") reasons.push(`Options: ${gammaRegime}`);
  if (input.oiQuadrant) reasons.push(`OI: ${input.oiQuadrant}`);
  if (input.funding !== undefined) reasons.push(`Funding: ${(input.funding * 100).toFixed(4)}%`);
  const bias: ContextBias = gammaRegime === "POSITIVE_GAMMA" && vaPosition === "INSIDE_VA"
    ? "RANGE"
    : score >= 2 ? "BULLISH" : score <= -2 ? "BEARISH" : "RANGE";
  return { bias, vaPosition, gammaRegime, reasons };
}

interface CandidateLevel { readonly label: string; readonly price: number }

function evalLocation(
  price: number,
  atr: number,
  vwap: number,
  vp: VolumeProfileResult | undefined,
  options?: CryptoOptionsPositioning,
): FlowReadSnapshot["location"] {
  const levels: CandidateLevel[] = [];
  if (vp) {
    levels.push({ label: "POC", price: vp.poc }, { label: "VAH", price: vp.vah }, { label: "VAL", price: vp.val });
    for (const lvn of vp.lvns) levels.push({ label: "LVN", price: lvn });
  }
  if (vwap > 0) levels.push({ label: "VWAP", price: vwap });
  if (options?.optionsAvailable) {
    if (options.callWall) levels.push({ label: "Call Wall", price: options.callWall });
    if (options.putWall) levels.push({ label: "Put Wall", price: options.putWall });
    if (options.gammaFlip) levels.push({ label: "Gamma Flip", price: options.gammaFlip });
  }
  const denom = atr > 0 ? atr : Math.max(price * 0.005, 1e-6);
  const near = levels
    .map((l) => ({ ...l, distAtr: (l.price - price) / denom }))
    .sort((a, b) => Math.abs(a.distAtr) - Math.abs(b.distAtr))[0];
  const atLvn = vp ? vp.lvns.some((lvn) => Math.abs(lvn - price) / denom <= NEAR_ATR) : false;
  const reasons: string[] = [];
  if (atLvn) reasons.push("Price inside/near LVN fast-travel zone");
  if (near) reasons.push(`Nearest: ${near.label} @ ${near.price.toFixed(2)} (${near.distAtr.toFixed(1)} ATR)`);
  const zone: LocationZone = !vp ? "NO_TRADE"
    : price <= vp.val + denom * 0.5 ? "SUPPORT"
      : price >= vp.vah - denom * 0.5 ? "RESISTANCE"
        : near && Math.abs(near.distAtr) <= NEAR_ATR ? (near.price <= price ? "SUPPORT" : "RESISTANCE")
          : "BREAKOUT_ZONE";
  return { zone, atLvn, nearLevel: near, reasons };
}

function isBreakdownOrBreakout(bars: readonly FlowBar[], atr: number, vp?: VolumeProfileResult): "bull" | "bear" | undefined {
  if (bars.length < 10 || !vp) return undefined;
  const last = bars[bars.length - 1]!;
  const avgVol = bars.slice(-15, -1).reduce((s, b) => s + b.v, 0) / Math.max(1, Math.min(14, bars.length - 1));
  const highVol = last.v >= avgVol * 1.5;
  const delta = last.v * (2 * last.buyR - 1);
  if (highVol && last.c > vp.vah && delta > 0 && last.c - last.o > atr * 0.4) return "bull";
  if (highVol && last.c < vp.val && delta < 0 && last.o - last.c > atr * 0.4) return "bear";
  return undefined;
}

function evalConfirmation(
  bars: readonly FlowBar[],
  atr: number,
  vp: VolumeProfileResult | undefined,
  flow: OrderFlowSeries,
  gamma: GammaRegime,
): FlowReadSnapshot["confirmation"] {
  const lastIdx = bars.length - 1;
  const mark = [...flow.marks].reverse().find((m) => lastIdx - m.idx <= RECENT_MARK_BARS);
  const div = [...flow.divergences].reverse().find((d) => lastIdx - d.toIdx <= RECENT_MARK_BARS + 3);
  const brk = isBreakdownOrBreakout(bars, atr, vp);
  const sig = (dir: "bull" | "bear"): ConfirmationSignal => (dir === "bull" ? "LONG_TRIGGER" : "SHORT_TRIGGER");

  if (gamma === "POSITIVE_GAMMA") {
    if (mark?.kind === "absorb") return { signal: sig(mark.dir), matrixRule: "+GEX + Absorption (mean reversion)", pattern: "ABSORPTION", reasons: [`${mark.dir} absorption (${mark.volumeRatio.toFixed(1)}x vol)`] };
    if (div) return { signal: sig(div.dir), matrixRule: "+GEX + CVD Divergence", pattern: "CVD_DIVERGENCE", reasons: [`${div.dir} CVD divergence`] };
    return { signal: "WAIT", matrixRule: "+GEX requires absorption/divergence (skip breakout chase)", pattern: "NONE", reasons: ["Awaiting absorption at key level"] };
  }
  const prefix = gamma === "NEGATIVE_GAMMA" ? "-GEX" : "Futures";
  if (mark?.kind === "exhaust") return { signal: sig(mark.dir), matrixRule: `${prefix} + Exhaustion`, pattern: "EXHAUSTION", reasons: [`${mark.dir} exhaustion stall`] };
  if (brk) return { signal: sig(brk), matrixRule: `${prefix} + Volume/CVD Breakout`, pattern: "BREAKOUT_CVD", reasons: [`${brk} expansion confirmed by volume & delta`] };
  if (gamma === "UNAVAILABLE" && mark?.kind === "absorb") {
    return { signal: sig(mark.dir), matrixRule: "Futures-Only + Absorption", pattern: "ABSORPTION", reasons: [`${mark.dir} absorption (${mark.volumeRatio.toFixed(1)}x vol)`] };
  }
  return { signal: "WAIT", matrixRule: gamma === "NEGATIVE_GAMMA" ? "-GEX awaits exhaustion or confirmed break" : "Awaiting order-flow confirmation", pattern: "NONE", reasons: ["No active confirmation trigger"] };
}

function evalCrashRisk(
  bars: readonly FlowBar[],
  price: number,
  atr: number,
  vp: VolumeProfileResult | undefined,
  flow: OrderFlowSeries,
  input: FlowReadInput,
): FlowReadSnapshot["crashRisk"] {
  const opt = input.options;
  const hasOpt = Boolean(opt?.optionsAvailable);
  const denom = atr > 0 ? atr : Math.max(price * 0.005, 1e-6);
  const posSup = hasOpt && opt!.strikes.some((s) => s.strike < price && s.strike >= price - 3 * denom && s.gexUsd > 0);
  const overNeg = hasOpt && opt!.strikes.some((s) => s.strike >= price && s.dexUsd < 0 && s.charmUsdPerDay < 0);
  const negVanna = hasOpt && opt!.strikes.some((s) => s.strike <= price && s.vannaUsdPerVolPct < 0);
  const volUp = opt?.dvolTrend === "RISING" || (opt?.atmIvPct ?? 0) >= 85;
  const brkDown = isBreakdownOrBreakout(bars, atr, vp) === "bear" || (flow.lastCvdSlope < 0 && vp !== undefined && price < vp.val);
  const belowPivot = hasOpt && ((opt!.maxNegGexStrike !== undefined && price < opt!.maxNegGexStrike) || (opt!.gammaFlip !== undefined && price < opt!.gammaFlip));
  const factors: CrashFactor[] = [
    { id: "neg-gex", label: "Negative net dealer GEX", available: hasOpt, triggered: hasOpt && opt!.netGexUsd < 0 },
    { id: "below-pivot", label: "Below negative gamma pivot / flip", available: hasOpt, triggered: belowPivot },
    { id: "no-support", label: "No positive gamma support below", available: hasOpt, triggered: hasOpt && !posSup },
    { id: "neg-dex-charm", label: "Negative DEX & Charm overhead", available: hasOpt, triggered: Boolean(overNeg) },
    { id: "neg-vanna-vol", label: "Negative Vanna + rising IV/DVOL", available: hasOpt, triggered: Boolean(negVanna && volUp) },
    { id: "flow-breakdown", label: "Key-level breakdown + bearish CVD", available: true, triggered: brkDown },
  ];
  const score = factors.filter((f) => f.triggered).length;
  const level: CrashRiskLevel = score >= 5 ? "EXTREME" : score >= 4 ? "HIGH" : score >= 2 ? "ELEVATED" : "LOW";
  const cryptoAccelerators: string[] = [];
  if ((input.funding ?? 0) >= 0.0005) cryptoAccelerators.push("Crowded positive funding");
  if ((input.oiChangePct ?? 0) <= -4) cryptoAccelerators.push("Rapid OI liquidation drop");
  if (input.thinBookDepth) cryptoAccelerators.push("Thin order-book depth");
  return { score, maxScore: 6, level, factors, cryptoAccelerators };
}

function buildPlan(
  signal: ConfirmationSignal,
  price: number,
  atr: number,
  vp: VolumeProfileResult | undefined,
  options?: CryptoOptionsPositioning,
): FlowReadPlan | undefined {
  if (signal === "WAIT" || price <= 0) return undefined;
  const side = signal === "LONG_TRIGGER" ? "long" : "short";
  const riskDist = Math.max(atr * 1.2, price * 0.004);
  const stop = side === "long" ? price - riskDist : price + riskDist;
  const candidateTargets = [vp?.poc, side === "long" ? vp?.vah : vp?.val, side === "long" ? options?.callWall : options?.putWall]
    .filter((v): v is number => v !== undefined && (side === "long" ? v > price + riskDist * 0.8 : v < price - riskDist * 0.8));
  const target = candidateTargets[0] ?? (side === "long" ? price + riskDist * 2 : price - riskDist * 2);
  const rr = Math.abs(target - price) / Math.abs(price - stop);
  return { side, entry: price, stop, target, rr, note: `Stop 1.2 ATR behind structure; target ${candidateTargets[0] ? "liquidity/GEX level" : "2.0 R:R"}` };
}

function evalMonitor(
  activeSide: "long" | "short" | undefined,
  signal: ConfirmationSignal,
  crashLevel: CrashRiskLevel,
): FlowReadSnapshot["monitor"] {
  if (!activeSide) return undefined;
  if (activeSide === "long" && (crashLevel === "EXTREME" || signal === "SHORT_TRIGGER")) {
    return { action: "EXIT", reason: crashLevel === "EXTREME" ? "Extreme crash risk (5+/6)" : "Bearish reversal trigger" };
  }
  if (activeSide === "short" && signal === "LONG_TRIGGER") {
    return { action: "EXIT", reason: "Bullish absorption/reversal against short" };
  }
  if (activeSide === "long" && crashLevel === "HIGH") {
    return { action: "REDUCE", reason: "High bearish crash risk (4/6)" };
  }
  return { action: "HOLD", reason: "No invalidation in order flow or positioning" };
}

/** Runs the full 3-Step FlowRead framework + 6-Factor Crash Risk Filter. */
export function evaluateFlowRead(input: FlowReadInput): FlowReadSnapshot {
  const bars = normalizeFlowBars(input.bars);
  const price = input.price && input.price > 0 ? input.price : (bars[bars.length - 1]?.c ?? 0);
  const atr = computeAtr(bars);
  const vwap = computeSessionVwap(bars);
  const rollingVp = computeVolumeProfile(bars);
  const sessionVp = computeSessionVolumeProfile(bars);
  const activeVp = sessionVp ?? rollingVp;
  const orderFlow = analyzeOrderFlowSeries(bars);
  const mode: FlowReadMode = input.options?.optionsAvailable ? "OPTIONS_ENHANCED" : "FUTURES_ONLY";
  const context = evalContext(price, activeVp, orderFlow, input);
  const location = evalLocation(price, atr, vwap, activeVp, input.options);
  const confirmation = evalConfirmation(bars, atr, activeVp, orderFlow, context.gammaRegime);
  const crashRisk = evalCrashRisk(bars, price, atr, activeVp, orderFlow, input);
  const plan = buildPlan(confirmation.signal, price, atr, activeVp, input.options);
  const monitor = evalMonitor(input.activeSide, confirmation.signal, crashRisk.level);
  return { mode, price, atr, vwap, sessionVp, rollingVp, orderFlow, options: input.options, context, location, confirmation, crashRisk, plan, monitor };
}
