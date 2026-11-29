import { describe, expect, test } from "bun:test";
import { basisBps, fundingCountdown, fundingPct, isMarkStale } from "./terminal-derivs";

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
});
