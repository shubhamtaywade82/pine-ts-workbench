import { describe, expect, it } from "bun:test";
import {
  analyzeOrderFlowSeries,
  computeSessionVolumeProfile,
  computeVolumeProfile,
  normalizeFlowBars,
  type FlowBar,
} from "./flowread-profile";

const DAY_MS = 86_400_000;

function makeBar(i: number, o: number, h: number, l: number, c: number, v: number, buyR = 0.5): FlowBar {
  return { t: DAY_MS * 10 + i * 300_000, o, h, l, c, v, buyR };
}

describe("normalizeFlowBars", () => {
  it("should normalize FeedBar with takerBuyVolume and SMC Bar with buyR consistently", () => {
    const out = normalizeFlowBars([
      { time: 1_700_000_000_000, open: 100, high: 105, low: 99, close: 104, volume: 200, takerBuyVolume: 150 },
      { t: 1_700_000_300_000, o: 104, h: 106, l: 102, c: 103, v: 100, buyR: 0.25 },
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]?.buyR).toBeCloseTo(0.75, 5);
    expect(out[1]?.buyR).toBeCloseTo(0.25, 5);
  });
});

describe("computeVolumeProfile", () => {
  it("should identify POC, 70% Value Area (VAH/VAL), HVN peaks, and LVN valleys", () => {
    const bars: FlowBar[] = [
      // Lower HVN cluster around 100-102
      makeBar(0, 100, 102, 100, 101, 1000, 0.6),
      makeBar(1, 101, 102, 100, 101, 1200, 0.55),
      makeBar(2, 100, 102, 100, 101, 1100, 0.5),
      // Fast travel LVN gap between 103 and 107
      makeBar(3, 102, 108, 102, 108, 80, 0.8),
      // Upper HVN cluster around 108-110 (highest volume = POC)
      makeBar(4, 108, 110, 108, 109, 2000, 0.45),
      makeBar(5, 109, 110, 108, 109, 2200, 0.5),
      makeBar(6, 108, 110, 108, 109, 1800, 0.4),
    ];

    const vp = computeVolumeProfile(bars, 10);
    expect(vp).toBeDefined();
    expect(vp!.totalVolume).toBeCloseTo(9380, 3);
    expect(vp!.poc).toBeGreaterThanOrEqual(108);
    expect(vp!.poc).toBeLessThanOrEqual(110);
    expect(vp!.vah).toBeGreaterThanOrEqual(vp!.poc);
    expect(vp!.val).toBeLessThan(vp!.poc);
    expect(vp!.hvns.length).toBeGreaterThanOrEqual(1);
    expect(vp!.lvns.some((lvn) => lvn > 102 && lvn < 108)).toBe(true);
  });

  it("should isolate latest UTC day bars in computeSessionVolumeProfile", () => {
    const bars: FlowBar[] = [
      { t: DAY_MS * 9 + 60_000, o: 50, h: 52, l: 50, c: 51, v: 5000, buyR: 0.5 },
      { t: DAY_MS * 10 + 60_000, o: 100, h: 102, l: 100, c: 101, v: 500, buyR: 0.6 },
    ];
    const session = computeSessionVolumeProfile(bars, 6);
    expect(session).toBeDefined();
    expect(session!.totalVolume).toBeCloseTo(500, 5);
    expect(session!.poc).toBeGreaterThanOrEqual(100);
  });

  it("should handle zero volume and flat prices without NaN", () => {
    const flat = [makeBar(0, 100, 100, 100, 100, 0, 0.5)];
    expect(computeVolumeProfile(flat)).toBeUndefined();
    const flatWithVol = [makeBar(0, 100, 100, 100, 100, 100, 0.5)];
    const vp = computeVolumeProfile(flatWithVol, 6);
    expect(vp?.poc).toBe(100);
    expect(Number.isFinite(vp?.vah)).toBe(true);
  });
});

describe("analyzeOrderFlowSeries", () => {
  it("should compute CVD and detect bullish absorption and bearish exhaustion", () => {
    const bars: FlowBar[] = [];
    for (let i = 0; i < 20; i++) {
      bars.push(makeBar(i, 100, 101, 99, 100, 100, 0.5));
    }
    // Bullish absorption: massive selling delta (buyR=0.15) on 4x volume, price closes flat/up
    bars.push(makeBar(20, 100, 100.3, 99.7, 100.1, 400, 0.15));
    // Strong rally run then fading shrinking balanced volume = bearish exhaustion
    for (let i = 21; i <= 26; i++) {
      bars.push(makeBar(i, 100 + (i - 21) * 1.2, 102 + (i - 21) * 1.2, 100 + (i - 21) * 1.2, 101.2 + (i - 21) * 1.2, 140, 0.7));
    }
    bars.push(makeBar(27, 107.2, 107.5, 107.0, 107.3, 60, 0.52));
    bars.push(makeBar(28, 107.3, 107.6, 107.1, 107.4, 45, 0.51));
    bars.push(makeBar(29, 107.4, 107.6, 107.2, 107.4, 30, 0.50));

    const flow = analyzeOrderFlowSeries(bars);
    expect(flow.cvd).toHaveLength(30);
    expect(flow.marks.some((m) => m.kind === "absorb" && m.dir === "bull" && m.idx === 20)).toBe(true);
    expect(flow.marks.some((m) => m.kind === "exhaust" && m.dir === "bear" && m.idx >= 28)).toBe(true);
  });
});
