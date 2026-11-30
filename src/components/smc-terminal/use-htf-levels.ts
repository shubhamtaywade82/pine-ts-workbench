import { useEffect, useState } from "react";
import { INTERVAL_MS, type ChartInterval } from "@/lib/public-binance-feed";
import { VENUE_FEEDS, type Venue } from "./terminal-venue";
import { htfLevels, type HtfLevel } from "./terminal-htf-levels";
import { convertBars } from "./use-binance-live";

const SOURCES: ReadonlyArray<{ interval: ChartInterval; name: string }> = [{ interval: "15m", name: "15M" }, { interval: "1h", name: "1H" }];
const BARS = 300;
// Higher-timeframe levels move at most once per 15 minutes; a minute is fresh enough and costs two requests.
const REFRESH_MS = 60_000;
const NONE: HtfLevel[] = [];

/** 15m and 1h structure and zones near price, for the 1s/1m execution view. Empty when disabled. */
export function useHtfLevels(symbol: string, venue: Venue, tick: number, isEnabled: boolean): HtfLevel[] {
  const [levels, setLevels] = useState<HtfLevel[]>(NONE);
  useEffect(() => {
    setLevels(NONE);
    if (!isEnabled) return undefined;
    let isDisposed = false;
    const load = async (): Promise<void> => {
      const results = await Promise.allSettled(SOURCES.map(async ({ interval, name }) => {
        const bars = convertBars(await VENUE_FEEDS[venue].fetchBars(symbol, interval, BARS));
        const closed = bars.filter((b) => b.t + INTERVAL_MS[interval] <= Date.now());
        return htfLevels(closed, name, tick);
      }));
      if (!isDisposed) setLevels(results.flatMap((r) => (r.status === "fulfilled" ? r.value : [])));
    };
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => { isDisposed = true; clearInterval(timer); };
  }, [symbol, venue, tick, isEnabled]);
  return levels;
}
