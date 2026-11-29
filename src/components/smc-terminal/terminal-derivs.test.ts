import { describe, expect, test } from "bun:test";
import { basisBps, describePerp, fundingCountdown, fundingPct, isMarkStale } from "./terminal-derivs";

describe("derivatives header helpers", () => {
  test("basis is positive when the perp trades above the index", () => {
    expect(basisBps(100.1, 100)).toBeCloseTo(10);
    expect(basisBps(99.9, 100)).toBeCloseTo(-10);
    expect(basisBps(100, 0)).toBe(0);
  });

  test("counts down to funding and stops at zero", () => {
    expect(fundingCountdown(3_600_000 + 61_000, 0)).toBe("01:01:01");
    expect(fundingCountdown(0, 5_000)).toBe("00:00:00");
  });

  test("formats funding and flags a silent stream as stale", () => {
    expect(fundingPct(0.0001)).toBe("+0.0100%");
    expect(fundingPct(-0.00025)).toBe("-0.0250%");
    expect(isMarkStale(0, 4_000)).toBe(false);
    expect(isMarkStale(0, 6_000)).toBe(true);
  });

  test("describes perpetual positioning in one sentence, and nothing on spot", () => {
    expect(describePerp(undefined)).toBeUndefined();
    const text = describePerp({ funding: 0.0001, basisBps: -3.3, positioning: { oi: 7e6, oiChangePct: 1.2, priceChangePct: 0.5, quadrant: "LONGS OPENING", lookback: 12, period: "5m", globalRatio: 3.6, takerBuyShare: 0.52 } })!;
    expect(text).toContain("longs pay shorts");
    expect(text).toContain("+1.2% over 12 5m periods (longs opening)");
    expect(text).toContain("taker buy 52%");
  });
});
