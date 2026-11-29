import type { PerpStatPoint, StatsPeriod } from "@/lib/binance-perp-stats";
import type { Bar } from "./terminal-types";

const PERIOD_OF: Record<number, StatsPeriod> = { 5: "5m", 15: "15m", 30: "30m", 60: "1h", 240: "4h" };
// Changes smaller than these are noise for the quadrant read.
const MIN_OI_CHANGE_PCT = 0.3;
const MIN_PRICE_CHANGE_PCT = 0.15;
const LOOKBACK_PERIODS = 12;

/** Binance positioning period for a chart timeframe in minutes; undefined below 5m, where none is published. */
export const statsPeriodFor = (tfMinutes: number): StatsPeriod | undefined => PERIOD_OF[tfMinutes];

export type Quadrant = "LONGS OPENING" | "SHORTS OPENING" | "SHORT COVERING" | "LONGS CLOSING" | "QUIET";

/** What price and open interest moving together usually mean. A description of who is acting, not a forecast. */
export function quadrantOf(pricePct: number, oiPct: number): Quadrant {
  if (Math.abs(oiPct) < MIN_OI_CHANGE_PCT || Math.abs(pricePct) < MIN_PRICE_CHANGE_PCT) return "QUIET";
  if (oiPct > 0) return pricePct > 0 ? "LONGS OPENING" : "SHORTS OPENING";
  return pricePct > 0 ? "SHORT COVERING" : "LONGS CLOSING";
}

export interface PositioningRead {
  oi: number;
  oiValue?: number;
  oiChangePct: number;
  priceChangePct: number;
  quadrant: Quadrant;
  globalRatio?: number;
  topRatio?: number;
  takerBuyShare?: number;
  /** Periods the changes are measured over. */
  lookback: number;
  period: StatsPeriod;
}

/** Latest positioning, with open interest and price change over the last few periods. Undefined until there is enough data. */
export function positioningRead(points: PerpStatPoint[], period: StatsPeriod, lookback: number = LOOKBACK_PERIODS): PositioningRead | undefined {
  const withOi = points.filter((p) => p.oi !== undefined);
  if (withOi.length <= lookback) return undefined;
  const [then, now] = [withOi[withOi.length - 1 - lookback], withOi[withOi.length - 1]];
  const latest = points[points.length - 1];
  const priceOf = (p: PerpStatPoint): number | undefined => (p.oi && p.oiValue ? p.oiValue / p.oi : undefined);
  const [p0, p1] = [priceOf(then), priceOf(now)];
  const oiChangePct = ((now.oi! - then.oi!) / then.oi!) * 100;
  const priceChangePct = p0 && p1 ? ((p1 - p0) / p0) * 100 : 0;
  return {
    oi: now.oi!, oiValue: now.oiValue, oiChangePct, priceChangePct, quadrant: quadrantOf(priceChangePct, oiChangePct),
    globalRatio: latest.globalRatio ?? now.globalRatio, topRatio: latest.topRatio ?? now.topRatio, takerBuyShare: latest.takerBuyShare, lookback, period,
  };
}

/** Open interest at the close of each bar, by bar index; NaN where Binance has no value. */
export function oiByBar(bars: Bar[], points: PerpStatPoint[]): number[] {
  const byT = new Map(points.map((p) => [p.t, p.oi]));
  return bars.map((b) => byT.get(b.t) ?? NaN);
}
