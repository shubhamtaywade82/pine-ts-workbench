import { describe, expect, test } from "bun:test";
import { mergePerpStats } from "./binance-perp-stats";

describe("perp positioning stats", () => {
  test("moves end-stamped values to the period's open time and keeps taker volume where it is", () => {
    const merged = mergePerpStats("5m",
      [{ timestamp: 600_000, sumOpenInterest: "100", sumOpenInterestValue: "7200" }],
      [{ timestamp: 600_000, longShortRatio: "3.5" }],
      [{ timestamp: 600_000, longShortRatio: "2.1" }],
      [{ timestamp: 300_000, buyVol: "75", sellVol: "25" }]);
    expect(merged).toEqual([{ t: 300_000, oi: 100, oiValue: 7200, globalRatio: 3.5, topRatio: 2.1, takerBuyShare: 0.75 }]);
  });

  test("tolerates a missing endpoint and junk values", () => {
    const merged = mergePerpStats("5m", [{ timestamp: 600_000, sumOpenInterest: "x" }], [], [], [{ timestamp: 300_000, buyVol: "0", sellVol: "0" }]);
    expect(merged).toEqual([{ t: 300_000, oi: undefined, oiValue: undefined }]);
  });
});
