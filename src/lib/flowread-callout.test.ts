import { describe, expect, it } from "bun:test";
import { computeCalloutLayout, resolveFlowReadAnchor } from "./flowread-callout";
import { evaluateFlowRead } from "./flowread-engine";
import type { RawOhlcvBar } from "./flowread-profile";

const DAY_MS = 86_400_000;

describe("resolveFlowReadAnchor", () => {
  it("should anchor on recent absorption mark time and nearest key level price", () => {
    const bars: RawOhlcvBar[] = [];
    for (let i = 0; i < 22; i++) {
      bars.push({ time: DAY_MS + i * 300_000, open: 100, high: 102, low: 98, close: 101, volume: 500, takerBuyVolume: 250 });
    }
    bars.push({ time: DAY_MS + 22 * 300_000, open: 100, high: 100.3, low: 99.1, close: 100.1, volume: 3000, takerBuyVolume: 400 });

    const snap = evaluateFlowRead({ bars, price: 100.1 });
    const anchor = resolveFlowReadAnchor(snap, bars);
    expect(anchor).toBeDefined();
    expect(anchor!.timeMs).toBe(DAY_MS + 22 * 300_000);
    expect(Number.isFinite(anchor!.price)).toBe(true);
    expect(anchor!.label.length).toBeGreaterThan(0);
  });
});

describe("computeCalloutLayout", () => {
  it("should stand at least 48px away from the forming candle when right-side space is open", () => {
    const layout = computeCalloutLayout({
      anchorX: 520,
      anchorY: 250,
      paneWidth: 1000,
      paneHeight: 500,
      cardWidth: 218,
      cardHeight: 30,
      leftScaleWidth: 0,
      rightScaleWidth: 64,
      candleGuard: { x: 520, topY: 190, bottomY: 310 },
    });

    expect(layout.showLeader).toBe(true);
    expect(layout.cardX - 520).toBeGreaterThanOrEqual(48);
    expect(["right", "top-right", "bottom-right"]).toContain(layout.placement!);
    expect(layout.cardX + 218).toBeLessThanOrEqual(1000 - 64);
  });

  it("should pick bottom-right when anchor is in upper pane and right space is open", () => {
    const layout = computeCalloutLayout({
      anchorX: 500,
      anchorY: 75,
      paneWidth: 1000,
      paneHeight: 500,
      cardWidth: 220,
      cardHeight: 160,
      leftScaleWidth: 0,
      rightScaleWidth: 64,
      candleGuard: { x: 500, topY: 50, bottomY: 140 },
    });

    expect(layout.placement).toBe("bottom-right");
    expect(layout.cardX).toBeGreaterThan(500 + 40);
    expect(layout.cardY).toBeGreaterThan(75);
  });

  it("should pick top-right when anchor is in lower pane and right space is open", () => {
    const layout = computeCalloutLayout({
      anchorX: 500,
      anchorY: 420,
      paneWidth: 1000,
      paneHeight: 500,
      cardWidth: 220,
      cardHeight: 160,
      leftScaleWidth: 0,
      rightScaleWidth: 64,
      candleGuard: { x: 500, topY: 360, bottomY: 450 },
    });

    expect(layout.placement).toBe("top-right");
    expect(layout.cardX).toBeGreaterThan(500 + 40);
    expect(layout.cardY + 160).toBeLessThan(420);
  });

  it("should pick top or bottom when right margin is tight without touching candleGuard", () => {
    const layout = computeCalloutLayout({
      anchorX: 780,
      anchorY: 420,
      paneWidth: 900,
      paneHeight: 500,
      cardWidth: 220,
      cardHeight: 160,
      leftScaleWidth: 0,
      rightScaleWidth: 64,
      candleGuard: { x: 780, topY: 390, bottomY: 450 },
    });

    expect(layout.showLeader).toBe(true);
    expect(["top", "top-left"]).toContain(layout.placement!);
    expect(layout.cardY + 160).toBeLessThanOrEqual(390);
  });

  it("should gracefully dock at bottom-left without leader when anchor is off-screen", () => {
    const layout = computeCalloutLayout({
      anchorX: null,
      anchorY: null,
      paneWidth: 900,
      paneHeight: 500,
      cardWidth: 210,
      cardHeight: 32,
      leftScaleWidth: 0,
      rightScaleWidth: 64,
    });

    expect(layout.showLeader).toBe(false);
    expect(layout.placement).toBe("docked");
    expect(layout.cardX).toBe(10);
  });
});
