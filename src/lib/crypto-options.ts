/**
 * Crypto Options Positioning & Analytical Greeks Engine (DEX, GEX, Charm, Vanna, Gamma Flip).
 * Supports explicit flow-weighted and OI-convention modes plus graceful fallback when unavailable.
 */

export type OptionsMethodology = "flow-weighted" | "oi-convention" | "unavailable";
export type GammaRegime = "POSITIVE_GAMMA" | "NEGATIVE_GAMMA" | "NEUTRAL" | "UNAVAILABLE";
export type VolTrend = "RISING" | "FALLING" | "FLAT";

export interface OptionContractInput {
  readonly symbol: string;
  readonly side: "call" | "put";
  readonly strike: number;
  readonly expiryMs: number;
  readonly openInterest: number;
  readonly iv: number;
  readonly delta?: number;
  readonly gamma?: number;
  /** Net taker buy minus sell volume in contracts; positive = takers bought (dealers short). */
  readonly netTakerFlow?: number;
}

export interface StrikeExposure {
  readonly strike: number;
  readonly callOi: number;
  readonly putOi: number;
  readonly gexUsd: number;
  readonly dexUsd: number;
  readonly charmUsdPerDay: number;
  readonly vannaUsdPerVolPct: number;
}

export interface CryptoOptionsPositioning {
  readonly symbol: string;
  readonly underlying: string;
  readonly optionsAvailable: boolean;
  readonly methodology: OptionsMethodology;
  readonly spot: number;
  readonly regime: GammaRegime;
  readonly netGexUsd: number;
  readonly netDexUsd: number;
  readonly netCharmUsdPerDay: number;
  readonly netVannaUsdPerVolPct: number;
  readonly gammaFlip?: number;
  readonly callWall?: number;
  readonly putWall?: number;
  readonly maxNegGexStrike?: number;
  readonly atmIvPct?: number;
  readonly dvol?: number;
  readonly dvolTrend?: VolTrend;
  readonly strikes: readonly StrikeExposure[];
  readonly updatedAt: number;
}

export interface Greeks {
  readonly delta: number;
  readonly gamma: number;
  readonly charmPerDay: number;
  readonly vannaPerVolPct: number;
}

const MS_PER_YEAR = 365 * 86_400_000;
const MIN_TIME_YEARS = 1 / (365 * 24);
const MIN_IV = 0.05;
const NEUTRAL_GEX_RATIO = 0.05;
const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);

const normalPdf = (x: number): number => INV_SQRT_2PI * Math.exp(-0.5 * x * x);

function normalCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x);
  const t = 1 / (1 + 0.2316419 * absX);
  const poly = t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const tail = normalPdf(absX) * poly;
  return sign === 1 ? 1 - tail : tail;
}

/** Analytical Black-Scholes Delta, Gamma, Charm (per day), and Vanna (per +1% IV) with r = 0. */
export function computeBlackScholesGreeks(
  spot: number,
  strike: number,
  timeYears: number,
  iv: number,
  side: "call" | "put",
): Greeks {
  if (spot <= 0 || strike <= 0) return { delta: 0, gamma: 0, charmPerDay: 0, vannaPerVolPct: 0 };
  const t = Math.max(timeYears, MIN_TIME_YEARS);
  const sigma = Math.max(iv, MIN_IV);
  const sqrtT = Math.sqrt(t);
  const d1 = (Math.log(spot / strike) + 0.5 * sigma * sigma * t) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const pdf = normalPdf(d1);
  const delta = side === "call" ? normalCdf(d1) : normalCdf(d1) - 1;
  const gamma = pdf / (spot * sigma * sqrtT);
  const charmPerDay = (pdf * d2) / (2 * t * 365);
  const vannaPerVolPct = (-pdf * (d2 / sigma)) * 0.01;
  return { delta, gamma, charmPerDay, vannaPerVolPct };
}

export function unavailableOptionsPositioning(symbol: string, spot: number, now = Date.now()): CryptoOptionsPositioning {
  return {
    symbol,
    underlying: symbol,
    optionsAvailable: false,
    methodology: "unavailable",
    spot,
    regime: "UNAVAILABLE",
    netGexUsd: 0,
    netDexUsd: 0,
    netCharmUsdPerDay: 0,
    netVannaUsdPerVolPct: 0,
    strikes: [],
    updatedAt: now,
  };
}

function dealerSignFor(c: OptionContractInput): { sign: number; hasFlow: boolean } {
  const flow = c.netTakerFlow;
  if (flow !== undefined && Math.abs(flow) > 0) {
    // Positive net taker buying implies dealers sold contracts (-1), and vice versa.
    const ratio = Math.max(-1, Math.min(1, -flow / Math.max(1, c.openInterest * 0.25)));
    if (Math.abs(ratio) >= 0.05) return { sign: ratio, hasFlow: true };
  }
  return { sign: c.side === "call" ? 1 : -1, hasFlow: false };
}

interface MutableStrike {
  callOi: number;
  putOi: number;
  gexUsd: number;
  dexUsd: number;
  charmUsdPerDay: number;
  vannaUsdPerVolPct: number;
}

function accumulateStrikes(
  contracts: readonly OptionContractInput[],
  spot: number,
  now: number,
): { byStrike: Map<number, MutableStrike>; usedFlow: boolean; atmIvSum: number; atmCount: number } {
  const byStrike = new Map<number, MutableStrike>();
  let usedFlow = false;
  let atmIvSum = 0;
  let atmCount = 0;
  for (const c of contracts) {
    if (c.openInterest <= 0 || c.strike <= 0) continue;
    const tYears = Math.max((c.expiryMs - now) / MS_PER_YEAR, MIN_TIME_YEARS);
    const bs = computeBlackScholesGreeks(spot, c.strike, tYears, c.iv, c.side);
    const delta = c.delta !== undefined && Number.isFinite(c.delta) ? c.delta : bs.delta;
    const gamma = c.gamma !== undefined && Number.isFinite(c.gamma) ? c.gamma : bs.gamma;
    const { sign, hasFlow } = dealerSignFor(c);
    if (hasFlow) usedFlow = true;
    const signedOi = c.openInterest * sign;
    const row = byStrike.get(c.strike) ?? { callOi: 0, putOi: 0, gexUsd: 0, dexUsd: 0, charmUsdPerDay: 0, vannaUsdPerVolPct: 0 };
    if (c.side === "call") row.callOi += c.openInterest;
    else row.putOi += c.openInterest;
    row.gexUsd += signedOi * gamma * spot * spot * 0.01;
    row.dexUsd += signedOi * delta * spot;
    row.charmUsdPerDay += signedOi * bs.charmPerDay * spot;
    row.vannaUsdPerVolPct += signedOi * bs.vannaPerVolPct * spot;
    byStrike.set(c.strike, row);
    if (Math.abs(c.strike - spot) / spot <= 0.05 && c.iv > 0) {
      atmIvSum += c.iv * 100;
      atmCount += 1;
    }
  }
  return { byStrike, usedFlow, atmIvSum, atmCount };
}

function findGammaFlip(strikes: readonly StrikeExposure[]): number | undefined {
  let cumulative = 0;
  for (let i = 0; i < strikes.length; i++) {
    const prev = cumulative;
    cumulative += strikes[i]!.gexUsd;
    if (i > 0 && prev !== 0 && Math.sign(prev) !== Math.sign(cumulative)) {
      const a = strikes[i - 1]!;
      const b = strikes[i]!;
      const denom = Math.abs(prev) + Math.abs(cumulative);
      return denom > 0 ? a.strike + ((b.strike - a.strike) * Math.abs(prev)) / denom : b.strike;
    }
  }
  return undefined;
}

function extremeStrike(
  strikes: readonly StrikeExposure[],
  scoreOf: (s: StrikeExposure) => number,
  keep: (score: number) => boolean,
): number | undefined {
  let best: { strike: number; score: number } | undefined;
  for (const s of strikes) {
    const score = scoreOf(s);
    if (keep(score) && (best === undefined || score > best.score)) best = { strike: s.strike, score };
  }
  return best?.strike;
}

/** Computes GEX, DEX, Charm, Vanna, Gamma Flip, and Call/Put walls for crypto options. */
export function computeCryptoOptionsPositioning(params: {
  readonly symbol: string;
  readonly underlying: string;
  readonly spot: number;
  readonly contracts: readonly OptionContractInput[];
  readonly dvol?: number;
  readonly dvolTrend?: VolTrend;
  readonly now?: number;
}): CryptoOptionsPositioning {
  const now = params.now ?? Date.now();
  if (params.spot <= 0 || params.contracts.length === 0) {
    return unavailableOptionsPositioning(params.symbol, params.spot, now);
  }
  const { byStrike, usedFlow, atmIvSum, atmCount } = accumulateStrikes(params.contracts, params.spot, now);
  const strikes: StrikeExposure[] = [...byStrike.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([strike, v]) => ({ strike, ...v }));
  if (strikes.length === 0) return unavailableOptionsPositioning(params.symbol, params.spot, now);

  let netGexUsd = 0;
  let absGexUsd = 0;
  let netDexUsd = 0;
  let netCharmUsdPerDay = 0;
  let netVannaUsdPerVolPct = 0;
  for (const s of strikes) {
    netGexUsd += s.gexUsd;
    absGexUsd += Math.abs(s.gexUsd);
    netDexUsd += s.dexUsd;
    netCharmUsdPerDay += s.charmUsdPerDay;
    netVannaUsdPerVolPct += s.vannaUsdPerVolPct;
  }
  const gexRatio = absGexUsd > 0 ? netGexUsd / absGexUsd : 0;
  const regime: GammaRegime = gexRatio >= NEUTRAL_GEX_RATIO
    ? "POSITIVE_GAMMA"
    : gexRatio <= -NEUTRAL_GEX_RATIO
      ? "NEGATIVE_GAMMA"
      : "NEUTRAL";

  return {
    symbol: params.symbol,
    underlying: params.underlying,
    optionsAvailable: true,
    methodology: usedFlow ? "flow-weighted" : "oi-convention",
    spot: params.spot,
    regime,
    netGexUsd,
    netDexUsd,
    netCharmUsdPerDay,
    netVannaUsdPerVolPct,
    gammaFlip: findGammaFlip(strikes),
    callWall: extremeStrike(strikes, (s) => (s.strike >= params.spot ? s.callOi : 0), (v) => v > 0),
    putWall: extremeStrike(strikes, (s) => (s.strike <= params.spot ? s.putOi : 0), (v) => v > 0),
    maxNegGexStrike: extremeStrike(strikes, (s) => -s.gexUsd, (v) => v > 0),
    atmIvPct: atmCount > 0 ? atmIvSum / atmCount : undefined,
    dvol: params.dvol,
    dvolTrend: params.dvolTrend,
    strikes,
    updatedAt: now,
  };
}
