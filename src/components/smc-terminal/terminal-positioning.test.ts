import { describe, expect, test } from "bun:test";
import { oiByBar, positioningRead, quadrantOf, statsPeriodFor } from "./terminal-positioning";
import type { Bar } from "./terminal-types";

describe("positioning read", () => {
  test("names the four price / open-interest quadrants and ignores small moves", () => {
    expect(quadrantOf(1, 2)).toBe("LONGS OPENING");
    expect(quadrantOf(-1, 2)).toBe("SHORTS OPENING");
    expect(quadrantOf(1, -2)).toBe("SHORT COVERING");
    expect(quadrantOf(-1, -2)).toBe("LONGS CLOSING");
    expect(quadrantOf(0.05, 5)).toBe("QUIET");
  });

  test("measures change over the lookback using price implied by OI value", () => {
    const points = Array.from({ length: 14 }, (_, i) => ({ t: i * 300_000, oi: 100 + i, oiValue: (100 + i) * (50 + i) }));
    const read = positioningRead(points, "5m", 12)!;
    expect(read.oiChangePct).toBeCloseTo(((113 - 101) / 101) * 100);
    expect(read.priceChangePct).toBeCloseTo(((63 - 51) / 51) * 100);
    expect(read.quadrant).toBe("LONGS OPENING");
    expect(positioningRead(points.slice(0, 5), "5m", 12)).toBeUndefined();
  });

  test("maps timeframes to published periods and OI onto bars", () => {
    expect(statsPeriodFor(5)).toBe("5m");
    expect(statsPeriodFor(1)).toBeUndefined();
    const bars = [{ t: 0 }, { t: 300_000 }] as Bar[];
    const oi = oiByBar(bars, [{ t: 300_000, oi: 7 }]);
    expect(Number.isNaN(oi[0])).toBe(true);
    expect(oi[1]).toBe(7);
  });
});
