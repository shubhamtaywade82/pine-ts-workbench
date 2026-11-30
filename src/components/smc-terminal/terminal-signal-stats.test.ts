import { describe, expect, it } from "bun:test";
import { buildSession, ensureBars } from "./terminal-simulation";
import {
  MIN_SAMPLES, bracketNetBps, collectSignals, evaluateSignals, summariseReturns, verdictOf, wilsonInterval,
} from "./terminal-signal-stats";

describe("signal statistics", () => {
  it("keeps the Wilson interval wide at small n and tight at large n", () => {
    const [smallLo, smallHi] = wilsonInterval(6, 10);
    const [bigLo, bigHi] = wilsonInterval(600, 1000);
    expect(smallHi - smallLo).toBeGreaterThan(bigHi - bigLo);
    expect(bigLo).toBeLessThan(60);
    expect(bigHi).toBeGreaterThan(60);
  });

  it("calls a clear, consistent winner an edge", () => {
    const returns = Array.from({ length: 60 }, (_, i) => (i % 5 === 0 ? -10 : 25));
    const baseline = Array.from({ length: 400 }, (_, i) => (i % 2 === 0 ? 5 : -5));
    expect(verdictOf(summariseReturns("X", 1, returns, baseline))).toBe("edge");
  });

  it("should not call a marginal winner an edge when dozens of signals are tested at once", () => {
    // 26 of 49 won against a 39% base: past the 95% bar on its own, but the kind of result 70 signal types produce by luck.
    const returns = Array.from({ length: 49 }, (_, i) => (Math.floor(((i + 1) * 26) / 49) > Math.floor((i * 26) / 49) ? 40 : -20));
    const wins = returns.filter((r) => r > 0).length;
    const baseline = Array.from({ length: 1000 }, (_, i) => (i % 100 < 39 ? 5 : -5));
    const stat = summariseReturns("X", 1, returns, baseline);
    expect(wins).toBe(26);
    expect(stat.ciLowPct).toBeGreaterThan(stat.baselineHitPct);
    expect(verdictOf(stat)).toBe("no-edge");
  });

  it("refuses to judge a handful of trades", () => {
    const returns = Array.from({ length: MIN_SAMPLES - 1 }, () => 50);
    expect(verdictOf(summariseReturns("X", 1, returns, [1, -1]))).toBe("too-few");
  });

  it("does not call a coin flip an edge", () => {
    const returns = Array.from({ length: 80 }, (_, i) => (i % 2 === 0 ? 10 : -10));
    const baseline = Array.from({ length: 400 }, (_, i) => (i % 2 === 0 ? 10 : -10));
    expect(verdictOf(summariseReturns("X", 1, returns, baseline))).toBe("no-edge");
  });

  it("only uses information available at each signal's bar", () => {
    const session = buildSession(0, 5);
    ensureBars(session, 450);
    const guard = 40;
    const cut = 300;
    const key = (s: { name: string; dir: number; idx: number }) => `${s.name}|${s.dir}|${s.idx}`;
    const early = collectSignals(session.bars, cut).filter((s) => s.idx < cut - guard).map(key);
    const full = collectSignals(session.bars, 450).filter((s) => s.idx < cut - guard).map(key);
    expect(early.sort()).toEqual(full.sort());
    expect(full.length).toBeGreaterThan(0);
  });

  it("returns one row per signal side with coherent counts", () => {
    const session = buildSession(0, 5);
    ensureBars(session, 450);
    const stats = evaluateSignals(session.bars, 450, 6);
    for (const s of stats) {
      expect(s.n).toBeGreaterThan(0);
      expect(s.hitPct).toBeGreaterThanOrEqual(0);
      expect(s.hitPct).toBeLessThanOrEqual(100);
    }
  });
});

describe("bracket outcome", () => {
  const flat = (i: number, c: number, h = c, l = c) => ({ t: i, o: c, h, l, c, v: 1, buyR: 0.5, path: [c, c] });
  const plan = { atr: 1, stopAtr: 1, targetAtr: 2, maxBars: 5, costBps: 20 };

  it("should book the target when price reaches it first", () => {
    const bars = [flat(0, 100), flat(1, 100.5, 101), flat(2, 101.5, 102.2, 101)];
    expect(bracketNetBps(bars, 0, 1, plan)).toBeCloseTo(200 - 20);
  });

  it("should book the stop when one bar touches both, since the order inside the bar is unknown", () => {
    const bars = [flat(0, 100), flat(1, 100, 102.5, 98.5)];
    expect(bracketNetBps(bars, 0, 1, plan)).toBeCloseTo(-100 - 20);
  });

  it("should close at the last bar's close when neither level is hit in time", () => {
    const bars = [flat(0, 100), ...Array.from({ length: 6 }, (_, i) => flat(i + 1, 100.5))];
    expect(bracketNetBps(bars, 0, -1, plan)).toBeCloseTo(-50 - 20);
  });
});
