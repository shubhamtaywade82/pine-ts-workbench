import { describe, expect, it } from "bun:test";
import { buildSession, ensureBars } from "./terminal-simulation";
import {
  MIN_SAMPLES, collectSignals, evaluateSignals, summariseReturns, verdictOf, wilsonInterval,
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
