import { useEffect, useMemo, useState } from "react";
import { fetchPerpStats, MAX_STATS_POINTS, statsPeriodMs, type PerpStatPoint, type StatsPeriod } from "@/lib/binance-perp-stats";
import { positioningRead, statsPeriodFor, type PositioningRead } from "./terminal-positioning";

// Binance publishes a period's statistics a little after it closes.
const PUBLISH_DELAY_MS = 20_000;
const RECENT_POINTS = 3;
const RETRY_MS = 30_000;
const FALLBACK_PERIOD: StatsPeriod = "5m";

export interface PerpStats {
  points: PerpStatPoint[];
  period: StatsPeriod;
  /** True when the points line up one-to-one with the chart's candles (the chart timeframe has its own period). */
  isChartAligned: boolean;
  read?: PositioningRead;
}

const merge = (old: PerpStatPoint[], fresh: PerpStatPoint[]): PerpStatPoint[] => {
  const byT = new Map(old.map((p) => [p.t, p]));
  for (const p of fresh) byT.set(p.t, { ...byT.get(p.t), ...p });
  return [...byT.values()].sort((a, b) => a.t - b.t).slice(-MAX_STATS_POINTS);
};

/** Open interest, long/short ratios and taker split for a perpetual, refreshed just after each period closes. */
export function usePerpStats(symbol: string, tfMinutes: number, isEnabled: boolean): PerpStats | undefined {
  const own = statsPeriodFor(tfMinutes);
  const period = own ?? FALLBACK_PERIOD;
  const [points, setPoints] = useState<PerpStatPoint[]>([]);

  useEffect(() => {
    setPoints([]);
    if (!isEnabled) return undefined;
    let isDisposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let have = false;
    const step = statsPeriodMs(period);
    const poll = async (): Promise<void> => {
      try {
        const fresh = await fetchPerpStats(symbol, period, have ? RECENT_POINTS : MAX_STATS_POINTS);
        if (isDisposed) return;
        have = true;
        setPoints((old) => merge(old, fresh));
        timer = setTimeout(poll, Math.ceil(Date.now() / step) * step + PUBLISH_DELAY_MS - Date.now());
      } catch {
        if (!isDisposed) timer = setTimeout(poll, RETRY_MS);
      }
    };
    void poll();
    return () => { isDisposed = true; clearTimeout(timer); };
  }, [symbol, period, isEnabled]);

  const read = useMemo(() => positioningRead(points, period), [points, period]);
  return isEnabled ? { points, period, isChartAligned: own !== undefined, read } : undefined;
}
