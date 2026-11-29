import { describe, expect, it } from "bun:test";
import type { Bar } from "./terminal-types";
import { bookBalance, computeMarketContext } from "./terminal-market-context";
import { alignmentOf } from "./terminal-context-badge";
import type { MtfRow } from "./use-multi-timeframe-bias";

const bar = (i: number, close: number, buyR: number): Bar => ({
  t: i * 60_000, o: close - 0.1, h: close + 0.3, l: close - 0.3, c: close, v: 1000, buyR, path: [close - 0.1, close],
});
const series = (n: number, close: (i: number) => number, buyR: number): Bar[] => Array.from({ length: n }, (_, i) => bar(i, close(i), buyR));

describe("market context", () => {
  it("needs enough history before it commits to a read", () => {
    const bars = series(10, (i) => 100 + i, 0.6);
    expect(computeMarketContext(bars, bars.length)).toBeUndefined();
  });

  it("reads a clean climb with buyer flow as bullish", () => {
    const bars = series(120, (i) => 100 + i * 0.5, 0.62);
    const ctx = computeMarketContext(bars, bars.length)!;
    expect(ctx.bias).toBe("BULLISH");
    expect(ctx.agree).toBeGreaterThanOrEqual(2);
  });

  it("reads a clean drop with seller flow as bearish", () => {
    const bars = series(120, (i) => 200 - i * 0.5, 0.38);
    expect(computeMarketContext(bars, bars.length)!.bias).toBe("BEARISH");
  });

  it("calls a sideways oscillation a range", () => {
    const bars = series(120, (i) => 100 + Math.sin(i / 2), 0.5);
    expect(computeMarketContext(bars, bars.length)!.bias).toBe("RANGE");
  });

  it("lets the order book tip the score without deciding it alone", () => {
    const bars = series(120, (i) => 100 + i * 0.5, 0.62);
    const withBids = computeMarketContext(bars, bars.length, 0.8)!;
    const withAsks = computeMarketContext(bars, bars.length, -0.8)!;
    expect(withBids.score).toBeGreaterThan(withAsks.score);
    expect(withAsks.bias).toBe("BULLISH");
  });

  it("sums resting size within the price window only", () => {
    const book = new Map<number, number>([[9990, 5], [10010, 7], [5000, 99]]);
    expect(bookBalance(book, 0.01, 100)).toEqual({ bids: 5, asks: 7 });
  });

  it("reports alignment only when most timeframes agree", () => {
    const row = (interval: MtfRow["interval"], bias: MtfRow["bias"]): MtfRow => ({ interval, bias, agree: 3, total: 4 });
    const aligned = alignmentOf([row("1m", "BULLISH"), row("5m", "BULLISH"), row("15m", "BULLISH"), row("1h", "BULLISH"), row("4h", "RANGE")]);
    expect(aligned.label).toBe("ALIGNED ▲ 4/5");
    const split = alignmentOf([row("1m", "BULLISH"), row("5m", "BEARISH"), row("15m", "BULLISH"), row("1h", "BEARISH"), row("4h", "RANGE")]);
    expect(split.label).toContain("MIXED");
  });
});
