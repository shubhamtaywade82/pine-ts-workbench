import type { ChartInterval } from "@/lib/public-binance-feed";
import { INTERVAL_MS } from "@/lib/public-binance-feed";
import type { Bar } from "./terminal-types";
import { detectTriggers, EMPTY_TRIGGER_STATE, type DetectedTrigger, type TriggerState } from "./terminal-triggers";
import { computeMarketContext, type MarketContext } from "./terminal-market-context";
import { computeAllFvgZones, type SimulationState } from "./terminal-simulation";

export const WATCH_INTERVALS: readonly ChartInterval[] = ["1m", "5m", "15m", "1h", "4h"];
/** Timeframe in minutes, the unit the journal and the rest of the terminal use. */
export const INTERVAL_MINUTES: Partial<Record<ChartInterval, number>> = { "1m": 1, "5m": 5, "15m": 15, "1h": 60, "4h": 240 };

const MAX_BARS = 600;
const ANALYSIS_WINDOW = 300;
const MIN_BARS = 40;
// After a gap (sleeping laptop, throttled tab) only the newest bars are judged; older ones are history, not news.
const MAX_CATCH_UP_BARS = 6;
// Binance needs a moment to publish the bar that just closed.
const POLL_DELAY_MS = 3_000;
const RETRY_MS = 5_000;
const MAX_FAST_RETRIES = 3;
const SLOW_RETRY_MS = 30_000;

export interface WatchSettings {
  enabled: boolean;
  /** Timeframes whose triggers are journaled and alerted. All of them still feed the bias strip. */
  alertIntervals: ChartInterval[];
}

// 1m is left out: its triggers are mostly fee-sized noise.
export const DEFAULT_WATCH_SETTINGS: WatchSettings = { enabled: true, alertIntervals: ["5m", "15m", "1h", "4h"] };
export const WATCH_SETTINGS_KEY = "smc-terminal:watch:v1";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function loadWatchSettings(storage: StorageLike): WatchSettings {
  try {
    const saved = JSON.parse(storage.getItem(WATCH_SETTINGS_KEY) ?? "{}") as Partial<WatchSettings>;
    const intervals = Array.isArray(saved.alertIntervals) ? saved.alertIntervals.filter((i) => WATCH_INTERVALS.includes(i)) : DEFAULT_WATCH_SETTINGS.alertIntervals;
    return { enabled: typeof saved.enabled === "boolean" ? saved.enabled : DEFAULT_WATCH_SETTINGS.enabled, alertIntervals: intervals };
  } catch {
    return DEFAULT_WATCH_SETTINGS;
  }
}

export function saveWatchSettings(storage: StorageLike, settings: WatchSettings): void {
  try { storage.setItem(WATCH_SETTINGS_KEY, JSON.stringify(settings)); } catch { /* setting simply will not persist */ }
}

/**
 * Merges freshly fetched klines into the closed bars already held. Binance always returns the forming candle last, so the
 * last fetched row is dropped by position, which stays right even if this machine's clock is off.
 */
export function mergeClosedBars(stored: Bar[], fetched: Bar[]): Bar[] {
  const byTime = new Map(stored.map((b) => [b.t, b]));
  for (const bar of fetched.slice(0, -1)) byTime.set(bar.t, bar);
  return [...byTime.values()].sort((a, b) => a.t - b.t).slice(-MAX_BARS);
}

export interface WatchState {
  lastProcessedT?: number;
  trigger: TriggerState;
}

export const EMPTY_WATCH_STATE: WatchState = { trigger: EMPTY_TRIGGER_STATE };

export interface WatchedTrigger extends DetectedTrigger {
  /** How many bars before the newest closed bar this fired; above 1 means it is catch-up, not fresh. */
  barsAgo: number;
}

export interface WatchResult {
  state: WatchState;
  triggers: WatchedTrigger[];
  /** The read on the newest closed bar; absent when nothing new was processed. */
  context?: MarketContext;
}

const windowEndingAt = (closed: Bar[], idx: number): Bar[] => closed.slice(Math.max(0, idx + 1 - ANALYSIS_WINDOW), idx + 1);

/**
 * Judges every closed bar not yet seen, oldest first, so a missed bar is caught up on instead of skipped. The very first
 * call only records where things stand: whatever already happened before watching began is not a trigger.
 */
export function processClosedBars(state: WatchState, closed: Bar[], alignment: "up" | "down" | "none", costBps?: number): WatchResult {
  if (closed.length < MIN_BARS) return { state, triggers: [] };
  const lastIdx = closed.length - 1;
  const isFirstRun = state.lastProcessedT === undefined;
  if (!isFirstRun && closed[lastIdx].t <= state.lastProcessedT!) return { state, triggers: [] };
  const unseen = closed.map((b, i) => i).filter((i) => isFirstRun ? i === lastIdx : closed[i].t > state.lastProcessedT!).slice(-MAX_CATCH_UP_BARS);
  let trigger = isFirstRun ? EMPTY_TRIGGER_STATE : state.trigger;
  const triggers: WatchedTrigger[] = [];
  let context: MarketContext | undefined;
  for (const i of unseen) {
    const window = windowEndingAt(closed, i);
    context = computeMarketContext(window, window.length);
    const detection = detectTriggers(trigger, { bars: window, count: window.length, bias: context?.bias, alignment, costBps });
    trigger = detection.state;
    if (!isFirstRun) triggers.push(...detection.triggers.map((t) => ({ ...t, barsAgo: lastIdx - i })));
  }
  return { state: { lastProcessedT: closed[lastIdx].t, trigger }, triggers, context };
}

/** When to ask for a timeframe again: just after the forming bar closes, which is two bar lengths after the last closed bar opened. */
export const nextPollAt = (closed: Bar[], interval: ChartInterval, now: number): number =>
  closed.length ? closed[closed.length - 1].t + 2 * INTERVAL_MS[interval] + POLL_DELAY_MS : now;

/** Retry delay after a poll that found nothing new (Binance a little late) or failed. */
export const retryDelayMs = (failures: number): number => (failures < MAX_FAST_RETRIES ? RETRY_MS : SLOW_RETRY_MS);

/**
 * A minimal chart state built from closed bars, so the same snapshot, level and plan code that serves the open chart can
 * describe any watched timeframe. A flat placeholder bar stands in for the forming candle, as in the live chart.
 */
export function stateFromBars(closed: Bar[], tick: number, tfMinutes: number, intervalMs: number): SimulationState {
  const last = closed[closed.length - 1];
  const forming: Bar = { ...last, t: last.t + intervalMs, o: last.c, h: last.c, l: last.c, v: 0, path: [last.c, last.c] };
  return {
    seedIdx: 0, seed: 0, tf: tfMinutes, rng: () => 0, bars: [...closed, forming], snaps: [], bigsSnap: [], events: [],
    zones: computeAllFvgZones(closed, tick), book: new Map(), bigs: new Map(), playhead: closed.length, startTime: closed[0]?.t ?? 0, tick,
  };
}
