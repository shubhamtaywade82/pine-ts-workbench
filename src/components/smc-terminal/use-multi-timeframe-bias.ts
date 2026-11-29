import { useEffect, useState } from "react";
import { fetchHistoricalBars, type ChartInterval } from "@/lib/public-binance-feed";
import { computeMarketContext, type Bias } from "./terminal-market-context";
import { convertBars } from "./use-binance-live";

export const MTF_INTERVALS: readonly ChartInterval[] = ["1m", "5m", "15m", "1h", "4h"];

export interface MtfRow {
  interval: ChartInterval;
  bias?: Bias;
  agree: number;
  total: number;
}

const HISTORY_BARS = 300;
const REFRESH_MS = 60_000;

/** The same bias read on each higher timeframe, from closed bars only (the forming bar would flip it mid-candle). */
async function readInterval(symbol: string, interval: ChartInterval): Promise<MtfRow> {
  const closed = convertBars(await fetchHistoricalBars(symbol, interval, HISTORY_BARS)).slice(0, -1);
  const ctx = computeMarketContext(closed, closed.length);
  return { interval, bias: ctx?.bias, agree: ctx?.agree ?? 0, total: ctx?.total ?? 0 };
}

/** Bias per timeframe for the symbol, refreshed once a minute. Rows keep their last value if a refresh fails. */
export function useMultiTimeframeBias(symbol: string, isEnabled: boolean): MtfRow[] {
  const [rows, setRows] = useState<MtfRow[]>([]);

  useEffect(() => {
    if (!isEnabled) return undefined;
    let isDisposed = false;
    setRows([]);
    const refresh = (): void => {
      Promise.allSettled(MTF_INTERVALS.map((interval) => readInterval(symbol, interval))).then((results) => {
        if (isDisposed) return;
        setRows((previous) => MTF_INTERVALS.map((interval, i) => {
          const result = results[i];
          return result.status === "fulfilled" ? result.value : previous.find((r) => r.interval === interval) ?? { interval, agree: 0, total: 0 };
        }));
      });
    };
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => { isDisposed = true; clearInterval(timer); };
  }, [symbol, isEnabled]);

  return rows;
}
