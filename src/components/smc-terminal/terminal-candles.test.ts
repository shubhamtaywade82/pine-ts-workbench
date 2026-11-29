import { describe, expect, it } from "bun:test";
import type { Bar } from "./terminal-types";
import { anatomyOf, contextAt } from "./terminal-candle-anatomy";
import { detectCandles, detectForming, type CandleDetection } from "./terminal-candles";
import { buildSession, ensureBars } from "./terminal-simulation";

const bar = (o: number, h: number, l: number, c: number, i = 0): Bar => ({ t: i * 60_000, o, h, l, c, v: 100, buyR: 0.5, path: [o, c] });

/** 24 steady candles moving one unit per bar, each with a range of 1.2. */
function trend(dir: 1 | -1, start = 100): Bar[] {
  return Array.from({ length: 24 }, (_, i) => {
    const o = start + dir * i;
    const c = o + dir * 0.8;
    return bar(o, Math.max(o, c) + 0.2, Math.min(o, c) - 0.2, c, i);
  });
}

const last = (bars: Bar[], extra: Bar[]): CandleDetection | undefined => {
  const all = [...bars, ...extra.map((b, k) => ({ ...b, t: (bars.length + k) * 60_000 }))];
  const found = detectCandles(all, all.length).filter((d) => d.endIdx === all.length - 1);
  return found[0];
};

describe("candle anatomy", () => {
  it("measures body and wicks, and copes with a zero-range candle", () => {
    const x = anatomyOf(bar(10, 12, 8, 11));
    expect(x.body).toBe(1);
    expect(x.upper).toBe(1);
    expect(x.lower).toBe(2);
    expect(x.bodyPct).toBeCloseTo(0.25);
    expect(anatomyOf(bar(5, 5, 5, 5)).bodyPct).toBe(0);
  });

  it("reads the trend from earlier bars only", () => {
    const down = trend(-1);
    expect(contextAt(down, 23).trend).toBe(-1);
    expect(contextAt(trend(1), 23).trend).toBe(1);
    expect(contextAt(down, 23).atr).toBeCloseTo(1.2);
  });
});

describe("candle patterns", () => {
  const down = trend(-1);
  const bottom = down[down.length - 1].c;
  const up = trend(1);
  const top = up[up.length - 1].c;

  it("calls a long lower wick after a fall a hammer, with its ratio", () => {
    const hit = last(down, [bar(bottom, bottom + 0.2, bottom - 1.6, bottom + 0.15)]);
    // Inside the last red body it is also a harami; that two-candle read leads and the hammer is kept alongside.
    expect([hit?.name, ...(hit?.also ?? [])]).toContain("HAMMER");
  });

  it("reports a hammer alone, with its wick ratio, when no two-candle pattern applies", () => {
    const flatRed = bar(bottom, bottom + 0.4, bottom - 0.4, bottom - 0.1);
    const hit = last(down, [flatRed, bar(bottom - 0.3, bottom - 0.1, bottom - 2, bottom - 0.15)]);
    expect(hit?.name).toBe("HAMMER");
    expect(hit?.note).toMatch(/LOWER WICK \d+\.\dx BODY/);
  });

  it("calls the same shape after a rise a hanging man", () => {
    expect(last(up, [bar(top, top + 0.2, top - 1.6, top + 0.15)])?.name).toBe("HANGING MAN");
  });

  it("finds a shooting star after a rise", () => {
    const hit = last(up, [bar(top, top + 1.6, top - 0.1, top - 0.15)]);
    expect([hit?.name, ...(hit?.also ?? [])]).toContain("SHOOTING STAR");
  });

  it("finds marubozu candles with no wicks", () => {
    expect(last(up, [bar(top, top + 1.5, top, top + 1.5)])?.name).toBe("BULLISH MARUBOZU");
    expect(last(down, [bar(bottom, bottom, bottom - 1.5, bottom - 1.5)])?.name).toBe("BEARISH MARUBOZU");
  });

  it("finds a bullish harami inside a strong red candle after a fall", () => {
    const big = bar(bottom, bottom + 0.1, bottom - 2.1, bottom - 2);
    const small = bar(bottom - 1.6, bottom - 1.1, bottom - 1.7, bottom - 1.2);
    const hit = last(down, [big, small]);
    expect(hit?.name).toBe("BULLISH HARAMI");
    expect(hit?.note).toBe("INSIDE THE LAST BODY");
  });

  it("finds a bullish engulfing after a fall", () => {
    const red = bar(bottom, bottom + 0.1, bottom - 1.1, bottom - 1);
    const green = bar(bottom - 1.1, bottom + 0.5, bottom - 1.2, bottom + 0.4);
    expect(last(down, [red, green])?.name).toBe("BULLISH ENGULFING");
  });

  it("finds three white soldiers and prefers them over a one-candle pattern", () => {
    const s = top;
    const soldiers = [bar(s, s + 1.3, s - 0.05, s + 1.2), bar(s + 0.8, s + 2.4, s + 0.75, s + 2.3), bar(s + 1.9, s + 3.5, s + 1.85, s + 3.4)];
    const hit = last(up, soldiers);
    expect(hit?.name).toBe("THREE WHITE SOLDIERS");
  });

  it("rejects near misses: a small wick, and a tiny candle", () => {
    expect(last(down, [bar(bottom, bottom + 0.2, bottom - 0.5, bottom + 0.15)])?.name).not.toBe("HAMMER");
    const tiny = last(down, [bar(bottom, bottom + 0.02, bottom - 0.1, bottom + 0.01)]);
    expect([tiny?.name, ...(tiny?.also ?? [])]).not.toContain("DOJI");
  });

  it("labels at most one pattern per candle", () => {
    const session = buildSession(0, 5);
    ensureBars(session, 400);
    const found = detectCandles(session.bars, 400);
    expect(new Set(found.map((d) => d.endIdx)).size).toBe(found.length);
  });

  it("never repaints: more bars never change an earlier detection", () => {
    const session = buildSession(1, 5);
    ensureBars(session, 400);
    const key = (d: { id: string }) => d.id;
    const early = detectCandles(session.bars, 250).map(key);
    const full = detectCandles(session.bars, 400).filter((d) => d.endIdx < 250).map(key);
    expect(full).toEqual(early);
    expect(early.length).toBeGreaterThan(0);
  });

  it("marks a pattern on the open candle as forming", () => {
    const all = [...down, bar(bottom, bottom + 0.2, bottom - 1.6, bottom + 0.15, 24)];
    expect(detectForming(all, all.length - 1)?.status).toBe("forming");
    expect(detectForming(all, all.length)).toBeUndefined();
  });
});
