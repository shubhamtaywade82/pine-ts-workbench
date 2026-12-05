import { describe, expect, it } from "bun:test";
import { evaluateFlowRead } from "./flowread-engine";
import { flowReadChartDrawings } from "./flowread-chart-levels";
import type { CryptoOptionsPositioning } from "./crypto-options";
import type { RawOhlcvBar } from "./flowread-profile";

const DAY_MS = 86_400_000;

describe("flowReadChartDrawings", () => {
  it("should emit VP POC/VAH/VAL, LVN, Flow Marks, and Options GEX levels", () => {
    const bars: RawOhlcvBar[] = [];
    for (let i = 0; i < 22; i++) {
      bars.push({ time: DAY_MS * 10 + i * 300_000, open: 100, high: 102, low: 98, close: 101, volume: 800, takerBuyVolume: 400 });
    }
    bars.push({ time: DAY_MS * 10 + 22 * 300_000, open: 100, high: 100.3, low: 99.1, close: 100.1, volume: 3500, takerBuyVolume: 500 });

    const options: CryptoOptionsPositioning = {
      symbol: "SOLUSDT",
      underlying: "SOL",
      optionsAvailable: true,
      methodology: "oi-convention",
      spot: 100.1,
      regime: "POSITIVE_GAMMA",
      netGexUsd: 1_500_000,
      netDexUsd: 500_000,
      netCharmUsdPerDay: 20_000,
      netVannaUsdPerVolPct: 40_000,
      gammaFlip: 97,
      callWall: 108,
      putWall: 95,
      strikes: [],
      updatedAt: DAY_MS * 10,
    };

    const snap = evaluateFlowRead({ bars, price: 100.1, options });
    const drawings = flowReadChartDrawings(snap, bars, 300_000, {
      showVolumeProfile: true,
      showGexLevels: true,
      showFlowMarks: true,
    });

    const texts = drawings.filter((d) => d.kind === "label").map((d) => d.text);
    expect(texts.some((t) => t.startsWith("POC"))).toBe(true);
    expect(texts.some((t) => t.startsWith("VAH"))).toBe(true);
    expect(texts.some((t) => t.startsWith("VAL"))).toBe(true);
    expect(texts.some((t) => t.startsWith("Call Wall"))).toBe(true);
    expect(texts.some((t) => t.startsWith("Put Wall"))).toBe(true);
    expect(texts.some((t) => t.startsWith("Gamma Flip"))).toBe(true);
    expect(texts.some((t) => t.includes("ABS"))).toBe(true);
  });

  it("should respect disabled toggles cleanly", () => {
    const bars: RawOhlcvBar[] = [{ time: DAY_MS, open: 100, high: 101, low: 99, close: 100, volume: 100 }];
    const snap = evaluateFlowRead({ bars, price: 100 });
    const drawings = flowReadChartDrawings(snap, bars, 300_000, {
      showVolumeProfile: false,
      showGexLevels: false,
      showFlowMarks: false,
    });
    expect(drawings).toHaveLength(0);
  });
});
