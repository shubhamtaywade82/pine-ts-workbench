import { describe, expect, it } from "bun:test";
import type { Bar } from "./terminal-types";
import { detectIndicatorEvents, ema, indicatorSeries, rsi } from "./terminal-indicators";
import { buildSession, ensureBars } from "./terminal-simulation";

const bars = (closes: number[], startDay = 0): Bar[] =>
  closes.map((c, i) => ({ t: startDay * 86_400_000 + i * 60_000, o: i ? closes[i - 1] : c, h: c + 0.1, l: c - 0.1, c, v: 100, buyR: 0.5, path: [c, c] }));

describe("indicator series", () => {
  it("computes an EMA that tracks a step toward the new level", () => {
    const out = ema([10, 10, 10, 20, 20, 20, 20, 20], 3);
    expect(out[2]).toBe(10);
    expect(out[3]).toBe(15);
    expect(out[7]).toBeGreaterThan(19);
  });

  it("puts RSI at 100 on a straight rise and near 0 on a straight fall", () => {
    const up = rsi(Array.from({ length: 30 }, (_, i) => i));
    expect(up[29]).toBe(100);
    expect(Number.isNaN(up[5])).toBe(true);
    const down = rsi(Array.from({ length: 30 }, (_, i) => 30 - i));
    expect(down[29]).toBeLessThan(1);
  });

  it("resets VWAP at the UTC day boundary", () => {
    const day1 = bars(Array.from({ length: 1440 }, () => 100));
    const day2 = bars([200, 200], 1);
    const s = indicatorSeries([...day1, ...day2], day1.length + 2);
    expect(s.vwap[day1.length]).toBeCloseTo(200);
  });
});

describe("indicator events", () => {
  it("flags an EMA cross when a fall turns into a rise", () => {
    const closes = [...Array.from({ length: 40 }, (_, i) => 100 - i * 0.5), ...Array.from({ length: 30 }, (_, i) => 80 + i)];
    const events = detectIndicatorEvents(bars(closes), closes.length);
    expect(events.some((e) => e.kind === "EMA CROSS" && e.dir === 1)).toBe(true);
  });

  it("finds a squeeze after quiet bars and its breakout", () => {
    const noisy = Array.from({ length: 130 }, (_, i) => 100 + Math.sin(i) * 3);
    const quiet = Array.from({ length: 15 }, () => 100);
    const closes = [...noisy, ...quiet, 104, 106];
    const events = detectIndicatorEvents(bars(closes), closes.length);
    expect(events.some((e) => e.kind === "SQUEEZE")).toBe(true);
    expect(events.some((e) => e.kind === "SQUEEZE BREAK" && e.dir === 1)).toBe(true);
  });

  it("stamps RSI divergence only after the second pivot is confirmed", () => {
    const session = buildSession(3, 5);
    ensureBars(session, 600);
    for (const e of detectIndicatorEvents(session.bars, 600).filter((x) => x.kind === "RSI DIV")) expect(e.idx).toBeGreaterThan(e.fromIdx!);
  });

  it("does not repaint with more history", () => {
    const session = buildSession(4, 5);
    ensureBars(session, 500);
    const key = (e: { kind: string; dir: number; idx: number }) => `${e.kind}${e.dir}@${e.idx}`;
    const early = detectIndicatorEvents(session.bars, 300).map(key);
    const full = detectIndicatorEvents(session.bars, 500).filter((e) => e.idx < 300).map(key);
    expect(full).toEqual(early);
    expect(early.length).toBeGreaterThan(0);
  });
});
