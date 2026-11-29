import { BINANCE_FUTURES_REST_URL } from "./binance-endpoints";

/** Periods Binance publishes positioning statistics for (no 1m: open-interest history starts at 5m). */
export type StatsPeriod = "5m" | "15m" | "30m" | "1h" | "2h" | "4h" | "6h" | "12h" | "1d";

const PERIOD_MS: Record<StatsPeriod, number> = {
  "5m": 300_000, "15m": 900_000, "30m": 1_800_000, "1h": 3_600_000, "2h": 7_200_000, "4h": 14_400_000, "6h": 21_600_000, "12h": 43_200_000, "1d": 86_400_000,
};
export const MAX_STATS_POINTS = 500;

/** Positioning over one period, keyed by the open time of the candle it describes. */
export interface PerpStatPoint {
  /** Open time of the period (matches the kline open time). */
  t: number;
  /** Open interest in contracts at the end of the period. */
  oi?: number;
  /** Open interest in quote currency at the end of the period. */
  oiValue?: number;
  /** Accounts long ÷ accounts short, all traders. */
  globalRatio?: number;
  /** Position size long ÷ short, top traders. */
  topRatio?: number;
  /** Share of taker volume that was buying, 0..1. */
  takerBuyShare?: number;
}

type Row = Record<string, string | number>;
const num = (v: string | number | undefined): number | undefined => (v === undefined || !Number.isFinite(Number(v)) ? undefined : Number(v));

async function getRows(path: string, symbol: string, period: StatsPeriod, limit: number): Promise<Row[]> {
  const res = await fetch(`${BINANCE_FUTURES_REST_URL}${path}?symbol=${symbol}&period=${period}&limit=${Math.min(limit, MAX_STATS_POINTS)}`);
  if (!res.ok) throw new Error(`Binance ${path} ${symbol} ${period} failed with ${res.status}`);
  const body: unknown = await res.json();
  return Array.isArray(body) ? (body as Row[]) : [];
}

/**
 * Open interest, long/short ratios and taker split, merged per period. Binance stamps open interest and the ratios at
 * the END of a period and taker volume at its START; both are moved to the period's open time so they line up with
 * candles. Endpoints that fail are simply missing from the result.
 */
export function mergePerpStats(period: StatsPeriod, oi: Row[], global: Row[], top: Row[], taker: Row[]): PerpStatPoint[] {
  const step = PERIOD_MS[period];
  const points = new Map<number, PerpStatPoint>();
  const at = (t: number): PerpStatPoint => points.get(t) ?? points.set(t, { t }).get(t)!;
  for (const r of oi) Object.assign(at(Number(r.timestamp) - step), { oi: num(r.sumOpenInterest), oiValue: num(r.sumOpenInterestValue) });
  for (const r of global) at(Number(r.timestamp) - step).globalRatio = num(r.longShortRatio);
  for (const r of top) at(Number(r.timestamp) - step).topRatio = num(r.longShortRatio);
  for (const r of taker) {
    const [buy, sell] = [num(r.buyVol) ?? 0, num(r.sellVol) ?? 0];
    if (buy + sell > 0) at(Number(r.timestamp)).takerBuyShare = buy / (buy + sell);
  }
  return [...points.values()].sort((a, b) => a.t - b.t);
}

export async function fetchPerpStats(symbol: string, period: StatsPeriod, limit: number): Promise<PerpStatPoint[]> {
  const settle = (p: Promise<Row[]>): Promise<Row[]> => p.catch(() => []);
  const [oi, global, top, taker] = await Promise.all([
    settle(getRows("/futures/data/openInterestHist", symbol, period, limit)),
    settle(getRows("/futures/data/globalLongShortAccountRatio", symbol, period, limit)),
    settle(getRows("/futures/data/topLongShortPositionRatio", symbol, period, limit)),
    settle(getRows("/futures/data/takerlongshortRatio", symbol, period, limit)),
  ]);
  return mergePerpStats(period, oi, global, top, taker);
}

export const statsPeriodMs = (period: StatsPeriod): number => PERIOD_MS[period];
