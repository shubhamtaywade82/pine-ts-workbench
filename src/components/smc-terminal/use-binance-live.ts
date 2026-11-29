import { useEffect, useRef, useState } from "react";
import {
  fetchHistoricalBars, type ChartInterval, type FeedBar,
} from "@/lib/public-binance-feed";
import { subscribeBook, subscribeDepthWalls, type BookSubscription, type WallsSubscription } from "@/lib/depth-feed-browser";
import { wallOptionsFor, type BookView, type Wall, type WallFrame } from "@/lib/depth-walls";
import { LevelActivity, type ActivityLevel, type LevelFlow } from "@/lib/level-activity";
import { SECOND_TF, type Bar, type MarketEvent } from "./terminal-types";
import { VENUE_FEEDS, type Venue } from "./terminal-venue";
import { buildIntraBarPath } from "./terminal-simulation";

export type LiveStatus = "connecting" | "live" | "reconnecting" | "failed";
const RETRY_BASE_MS = 2000;
const RETRY_MAX_MS = 15000;

interface LiveFeedCallbacks {
  onHistoricalLoaded: (bars: Bar[], tick: number) => void;
  onBook: (book: Map<number, number>, tick: number, activity: ReadonlyMap<number, LevelFlow>) => void;
  onLiveTrade: (price: number, quantity: number, aggressor: "buy" | "sell") => void;
  onLiveKline: (bar: Bar) => void;
  onTapeEvent: (event: Omit<MarketEvent, "bar">) => void;
}

export const TF_TO_INTERVAL: Record<number, ChartInterval> = {
  [SECOND_TF]: "1s", 1: "1m", 5: "5m", 15: "15m", 60: "1h",
};

/** Real aggressive-buy share from taker volume; falls back to a candle-colour guess when absent. */
function buyRatio(bar: FeedBar): number {
  if (bar.takerBuyVolume !== undefined && bar.volume > 0) return bar.takerBuyVolume / bar.volume;
  return bar.close >= bar.open ? 0.6 : 0.4;
}

export function convertBars(rawBars: Awaited<ReturnType<typeof fetchHistoricalBars>>): Bar[] {
  return rawBars.map((b) => {
    const o = b.open;
    const h = b.high;
    const l = b.low;
    const c = b.close;
    return {
      t: b.time, o, h, l, c, v: b.volume, buyR: buyRatio(b),
      path: buildIntraBarPath({ o, c, h, l }),
    };
  });
}

// Depth diffs arrive every ~100ms; repainting walls at 4Hz keeps them live without churning React state.
const BOOK_FLUSH_MS = 250;
// Enough history for structure and the previous day's high/low on 5m charts.
const HISTORY_BARS = 1000;
// Half-width around mid, in percent, that the shared depth feed must cover.
const BOOK_WINDOW_PCT = 1;

const MAX_TRACKED_WALLS = 10;

function levelsOf(book: BookView, side: "bid" | "ask", tick: number): ActivityLevel[] {
  const merged = new Map<number, number>();
  for (const [price, quantity] of book.levels(side)) {
    const idx = Math.round(price / tick);
    merged.set(idx, (merged.get(idx) ?? 0) + quantity);
  }
  return [...merged].map(([key, quantity]) => ({ key, quantity }));
}

function toTickMap(bids: ActivityLevel[], asks: ActivityLevel[]): Map<number, number> {
  const map = new Map<number, number>();
  for (const { key, quantity } of [...bids, ...asks]) map.set(key, (map.get(key) ?? 0) + quantity);
  return map;
}

type WallEvent = Omit<MarketEvent, "bar">;
export interface TrackedWall { wall: Wall; wasPulled: boolean; wasTested: boolean }

const wallEvent = (type: WallEvent["type"], wall: Wall): WallEvent =>
  ({ type, price: wall.price, size: wall.quantity, side: wall.side });

// "reduced" (<=85% of peak) happens on routine order edits; only a near-total drop is a real pull.
const isPulledStatus = (wall: Wall): boolean => wall.status === "removed";

/** A vanished wall is "broken" only if price traded through it; otherwise it just fell out of the top list. */
const hasPriceCrossed = (wall: Wall, mid: number): boolean =>
  wall.side === "bid" ? mid < wall.price : mid > wall.price;

/** Turns frame-to-frame wall changes into tape events: new, tested, pulled, broken. */
export function diffWalls(tracked: Map<string, TrackedWall>, frame: WallFrame): WallEvent[] {
  const events: WallEvent[] = [];
  const current = new Map<string, Wall>();
  for (const wall of [...frame.bids, ...frame.asks]) current.set(`${wall.side}:${wall.price}`, wall);
  for (const [key, wall] of current) {
    const seen = tracked.get(key);
    if (!seen) events.push(wallEvent("wall", wall));
    const pulledNow = isPulledStatus(wall);
    if (pulledNow && !seen?.wasPulled) events.push(wallEvent("pull", wall));
    const testedNow = wall.status === "tested";
    if (testedNow && !seen?.wasTested) events.push(wallEvent("held", wall));
    tracked.set(key, { wall, wasPulled: pulledNow, wasTested: testedNow || (seen?.wasTested ?? false) });
  }
  for (const [key, { wall }] of tracked) {
    if (current.has(key)) continue;
    if (hasPriceCrossed(wall, frame.mid)) events.push(wallEvent("brk", wall));
    tracked.delete(key);
  }
  return events;
}

export function useBinanceLive(
  { symbol, venue }: { symbol: string; venue: Venue },
  timeframe: number,
  isLiveMode: boolean,
  callbacks: LiveFeedCallbacks,
) {
  const [status, setStatus] = useState<LiveStatus>("connecting");
  const [attempt, setAttempt] = useState(0);
  const failuresRef = useRef(0);
  const cbRef = useRef(callbacks);
  useEffect(() => {
    cbRef.current = callbacks;
  });

  useEffect(() => {
    if (!isLiveMode || typeof window === "undefined") {
      setStatus("connecting");
      return undefined;
    }

    let isDisposed = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    // A dropped socket or failed history load would otherwise leave the chart frozen with no way back short of a reload.
    const scheduleRetry = (next: LiveStatus) => {
      if (isDisposed) return;
      setStatus(next);
      const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** failuresRef.current);
      failuresRef.current += 1;
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => setAttempt((n) => n + 1), delay);
    };
    setStatus("connecting");
    const feed = VENUE_FEEDS[venue];
    const interval = TF_TO_INTERVAL[timeframe] || "5m";
    let bookSub: BookSubscription | undefined;
    let wallsSub: WallsSubscription | undefined;
    let tick = 0;
    const activity = new LevelActivity();
    let flushTimer: ReturnType<typeof setInterval> | undefined;

    const startBookStream = () => {
      let latest: BookView | undefined;
      const trackedWalls = new Map<string, TrackedWall>();
      wallsSub = subscribeDepthWalls(symbol, wallOptionsFor(BOOK_WINDOW_PCT, 0, MAX_TRACKED_WALLS), (update) => {
        if (isDisposed || update.frame === undefined) return;
        for (const event of diffWalls(trackedWalls, update.frame)) cbRef.current.onTapeEvent(event);
      }, venue);
      bookSub = subscribeBook(symbol, BOOK_WINDOW_PCT, (state) => {
        latest = state.status === "live" ? state.book : undefined;
      }, venue);
      flushTimer = setInterval(() => {
        if (isDisposed || latest === undefined) return;
        const bids = levelsOf(latest, "bid", tick);
        const asks = levelsOf(latest, "ask", tick);
        const now = Date.now();
        activity.observeBook(now, bids, asks);
        cbRef.current.onBook(toTickMap(bids, asks), tick, activity.levels(now));
        latest = undefined;
      }, BOOK_FLUSH_MS);
    };

    const loadInitialData = async () => {
      try {
        const [rawBars, tickSize] = await Promise.all([
          feed.fetchBars(symbol, interval, HISTORY_BARS),
          feed.fetchTick(symbol),
        ]);
        if (isDisposed) return;
        tick = tickSize;
        cbRef.current.onHistoricalLoaded(convertBars(rawBars), tick);
        startBookStream();
        failuresRef.current = 0;
        setStatus("live");
      } catch {
        scheduleRetry("failed");
      }
    };

    void loadInitialData();

    const closeStream = feed.openStream(symbol, interval, {
      onOpen: () => { failuresRef.current = 0; setStatus("live"); },
      onClose: () => scheduleRetry("reconnecting"),
      onKline: (kline) => {
        if (isDisposed) return;
        const o = kline.open;
        const h = kline.high;
        const l = kline.low;
        const c = kline.close;
        const bar: Bar = {
          t: kline.time, o, h, l, c, v: kline.volume, buyR: buyRatio(kline),
          path: buildIntraBarPath({ o, c, h, l }),
        };
        cbRef.current.onLiveKline(bar);
      },
      onTrade: (trade) => {
        if (isDisposed) return;
        const price = trade.price;
        if (tick > 0) activity.observeTrade({ quantity: trade.quantity, aggressor: trade.aggressor, time: Date.now() }, Math.round(price / tick));
        cbRef.current.onLiveTrade(price, trade.quantity, trade.aggressor);
      },
    });

    return () => {
      isDisposed = true;
      clearTimeout(retryTimer);
      clearInterval(flushTimer);
      bookSub?.unsubscribe();
      wallsSub?.unsubscribe();
      closeStream();
    };
  }, [symbol, venue, timeframe, isLiveMode, attempt]);

  return { status, retryNow: () => { failuresRef.current = 0; setAttempt((n) => n + 1); } };
}
