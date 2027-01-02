import { useEffect, useRef, useState } from "react";
import type { ChartInterval } from "@/lib/public-binance-feed";
import { VENUE_FEEDS, type Venue } from "./terminal-venue";
import { roundTripCostBps } from "./terminal-costs";
import type { Bar } from "./terminal-types";
import type { MtfRow } from "./use-multi-timeframe-bias";
import { alignmentOf } from "./terminal-context-badge";
import { convertBars } from "./use-binance-live";
import {
  EMPTY_WATCH_STATE, INTERVAL_MINUTES, WATCH_INTERVALS, mergeClosedBars, nextPollAt, processClosedBars, retryDelayMs,
  type WatchSettings, type WatchState, type WatchedTrigger,
} from "./terminal-watcher";

const HISTORY_BARS = 300;
// After the first load only the last few bars can have changed.
const RECENT_BARS = 8;
const MIN_WAKE_MS = 250;
// The first round loads history for every timeframe; waiting a moment lets the chart itself finish starting up first.
const START_DELAY_MS = 2_000;

export interface WatchFeed {
  interval: ChartInterval;
  /** Timeframe in minutes. */
  tf: number;
  closed: Bar[];
  triggers: WatchedTrigger[];
  /** Every timeframe's bias as of this poll, so style alignment is read in step with the bar that closed. */
  rows: MtfRow[];
  /** A new bar closed on this timeframe since the last poll. */
  isNewBar: boolean;
}

export interface PollStatus {
  lastPolledAt: number;
  nextAt: number;
  failures: number;
  error?: string;
}

export interface WatchControls {
  settings: WatchSettings;
  update: (patch: Partial<WatchSettings>) => void;
  status: Partial<Record<ChartInterval, PollStatus>>;
}

interface Feed {
  closed: Bar[];
  state: WatchState;
  nextAt: number;
  failures: number;
  isBusy: boolean;
}

interface Inputs {
  symbol: string;
  venue: Venue;
  /** The chart's own timeframe: the live feed owns its triggers, so the watcher never emits them twice. */
  activeInterval?: ChartInterval;
  settings: WatchSettings;
  onFeed: (feed: WatchFeed) => void;
}

const emptyFeed = (): Feed => ({ closed: [], state: EMPTY_WATCH_STATE, nextAt: 0, failures: 0, isBusy: false });
const alignmentOfRows = (rows: MtfRow[]): "up" | "down" | "none" => {
  const label = alignmentOf(rows).label;
  return label.startsWith("ALIGNED ▲") ? "up" : label.startsWith("ALIGNED ▼") ? "down" : "none";
};
const yieldToBrowser = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Keeps a bias read and trigger detection running for every watched timeframe of the symbol. It asks Binance for a
 * timeframe only just after one of its bars closes (1m often, 4h a few times a day), fetches a handful of bars after
 * the first load, and works through due timeframes one at a time, yielding to the browser in between.
 */
export function useTimeframeWatcher({ symbol, venue, activeInterval, settings, onFeed }: Inputs): { rows: MtfRow[]; status: Partial<Record<ChartInterval, PollStatus>> } {
  const [rows, setRows] = useState<MtfRow[]>([]);
  const [status, setStatus] = useState<Partial<Record<ChartInterval, PollStatus>>>({});
  const latest = useRef({ activeInterval, settings, onFeed });
  latest.current = { activeInterval, settings, onFeed };

  useEffect(() => {
    let isDisposed = false;
    let isRunning = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const feeds = new Map<ChartInterval, Feed>(WATCH_INTERVALS.map((i) => [i, emptyFeed()]));
    const rowByInterval = new Map<ChartInterval, MtfRow>();
    setRows([]);
    setStatus({});

    const publishRows = (): void => setRows(WATCH_INTERVALS.flatMap((i) => rowByInterval.get(i) ?? []));

    async function pollOne(interval: ChartInterval, feed: Feed): Promise<void> {
      feed.isBusy = true;
      try {
        const raw = await VENUE_FEEDS[venue].fetchBars(symbol, interval, feed.closed.length ? RECENT_BARS : HISTORY_BARS);
        if (isDisposed) return;
        feed.closed = mergeClosedBars(feed.closed, convertBars(raw));
        const previousT = feed.state.lastProcessedT;
        const result = processClosedBars(feed.state, feed.closed, alignmentOfRows(WATCH_INTERVALS.flatMap((i) => rowByInterval.get(i) ?? [])), roundTripCostBps(venue));
        feed.state = result.state;
        const isNew = result.state.lastProcessedT !== previousT;
        if (result.context) {
          rowByInterval.set(interval, { interval, bias: result.context.bias, agree: result.context.agree, total: result.context.total });
          publishRows();
        }
        const { activeInterval: active, settings: current, onFeed: emit } = latest.current;
        const tf = INTERVAL_MINUTES[interval];
        // Every timeframe is emitted for style alignment; only alerting ones off the open chart carry triggers, so the chart's own are not journaled twice.
        const carriesTriggers = interval !== active && current.alertIntervals.includes(interval) && current.enabled;
        if (tf !== undefined) {
          emit({ interval, tf, closed: feed.closed, triggers: carriesTriggers ? result.triggers : [], rows: WATCH_INTERVALS.flatMap((i) => rowByInterval.get(i) ?? []), isNewBar: isNew });
        }
        feed.failures = isNew ? 0 : feed.failures + 1;
        feed.nextAt = isNew ? nextPollAt(feed.closed, interval, Date.now()) : Date.now() + retryDelayMs(feed.failures);
        setStatus((s) => ({ ...s, [interval]: { lastPolledAt: Date.now(), nextAt: feed.nextAt, failures: feed.failures } }));
      } catch (error) {
        feed.failures += 1;
        feed.nextAt = Date.now() + retryDelayMs(feed.failures);
        setStatus((s) => ({ ...s, [interval]: { lastPolledAt: Date.now(), nextAt: feed.nextAt, failures: feed.failures, error: error instanceof Error ? error.message : "failed" } }));
      } finally {
        feed.isBusy = false;
      }
    }

    const schedule = (): void => {
      clearTimeout(timer);
      if (isDisposed) return;
      const soonest = Math.min(...[...feeds.values()].map((f) => f.nextAt));
      timer = setTimeout(() => void run(), Math.max(MIN_WAKE_MS, soonest - Date.now()));
    };

    async function run(): Promise<void> {
      if (isRunning) return;
      isRunning = true;
      for (const interval of WATCH_INTERVALS) {
        const feed = feeds.get(interval)!;
        if (isDisposed) break;
        if (feed.isBusy || feed.nextAt > Date.now()) continue;
        await pollOne(interval, feed);
        await yieldToBrowser();
      }
      isRunning = false;
      schedule();
    }

    // A laptop that slept or a throttled background tab wakes up behind: catch up the moment it is visible again.
    const onVisible = (): void => { if (document.visibilityState === "visible") { clearTimeout(timer); timer = setTimeout(() => void run(), 0); } };
    document.addEventListener("visibilitychange", onVisible);
    timer = setTimeout(() => void run(), START_DELAY_MS);
    return () => { isDisposed = true; clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [symbol, venue]);

  return { rows, status };
}
