import { describe, expect, it } from "bun:test";
import type { Bar } from "./terminal-types";
import { EMPTY_WATCH_STATE, loadWatchSettings, mergeClosedBars, nextPollAt, processClosedBars, retryDelayMs, WATCH_SETTINGS_KEY } from "./terminal-watcher";

const STEP = 300_000;
const bar = (i: number, close = 100 + Math.sin(i / 4) * 2): Bar => ({ t: i * STEP, o: close - 0.1, h: close + 0.4, l: close - 0.4, c: close, v: 1000, buyR: 0.5, path: [close, close] });
const series = (n: number): Bar[] => Array.from({ length: n }, (_, i) => bar(i));

describe("watcher: merging klines", () => {
  it("drops the forming candle by position and never duplicates", () => {
    const stored = series(10);
    const fetched = [bar(8), bar(9), bar(10), bar(11)]; // 11 is forming
    const merged = mergeClosedBars(stored, fetched);
    expect(merged.map((b) => b.t)).toEqual(Array.from({ length: 11 }, (_, i) => i * STEP));
  });

  it("replaces a stored bar with its final values", () => {
    const merged = mergeClosedBars([bar(5, 100)], [bar(5, 123), bar(6)]);
    expect(merged).toHaveLength(1);
    expect(merged[0].c).toBe(123);
  });
});

describe("watcher: judging closed bars", () => {
  it("only records the baseline on the first run, never alerting on old history", () => {
    const first = processClosedBars(EMPTY_WATCH_STATE, series(120), "none");
    expect(first.triggers).toEqual([]);
    expect(first.state.lastProcessedT).toBe(119 * STEP);
    expect(first.context).toBeDefined();
  });

  it("does nothing until a new bar has closed", () => {
    const first = processClosedBars(EMPTY_WATCH_STATE, series(120), "none");
    const again = processClosedBars(first.state, series(120), "none");
    expect(again.state).toBe(first.state);
    expect(again.context).toBeUndefined();
  });

  it("advances once per new bar and catches up after a gap, newest bars only", () => {
    const first = processClosedBars(EMPTY_WATCH_STATE, series(120), "none");
    const gap = processClosedBars(first.state, series(160), "none");
    expect(gap.state.lastProcessedT).toBe(159 * STEP);
    expect(gap.triggers.every((t) => t.barsAgo >= 0 && t.barsAgo < 6)).toBe(true);
  });

  it("is deterministic: the same bars give the same result", () => {
    const a = processClosedBars(processClosedBars(EMPTY_WATCH_STATE, series(120), "none").state, series(140), "none");
    const b = processClosedBars(processClosedBars(EMPTY_WATCH_STATE, series(120), "none").state, series(140), "none");
    expect(a.triggers).toEqual(b.triggers);
  });

  it("refuses to judge a series that is too short", () => {
    expect(processClosedBars(EMPTY_WATCH_STATE, series(10), "none").state).toBe(EMPTY_WATCH_STATE);
  });
});

describe("watcher: scheduling and settings", () => {
  it("polls just after the forming bar closes", () => {
    const closed = series(50);
    expect(nextPollAt(closed, "5m", 0)).toBe(49 * STEP + 2 * STEP + 3_000);
  });

  it("retries quickly a few times, then slowly", () => {
    expect(retryDelayMs(0)).toBeLessThan(retryDelayMs(5));
  });

  it("repairs bad stored settings", () => {
    const store = new Map<string, string>([[WATCH_SETTINGS_KEY, JSON.stringify({ enabled: "yes", alertIntervals: ["5m", "2d", "4h"] })]]);
    const loaded = loadWatchSettings({ getItem: (k) => store.get(k) ?? null, setItem: () => undefined });
    expect(loaded.enabled).toBe(true);
    expect(loaded.alertIntervals).toEqual(["5m", "4h"]);
  });
});
