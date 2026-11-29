import { describe, expect, test } from "bun:test";
import type { Bar } from "./terminal-types";
import { detectOiSignals } from "./terminal-oi-signals";

const bar = (i: number, c: number, oi?: number, o = c - 0.1): Bar => ({ t: i * 300_000, o, h: Math.max(o, c) + 0.05, l: Math.min(o, c) - 0.05, c, v: 1, buyR: 0.5, path: [], oi });

describe("open-interest signals", () => {
  test("flags a surge in the bar's direction and a flush against it", () => {
    const calm = Array.from({ length: 60 }, (_, i) => bar(i, 100 + Math.sin(i) * 0.2, 1000 + (i % 2)));
    const surge = [...calm, bar(60, 100.5, 1100, 100)];
    expect(detectOiSignals(surge, surge.length).find((s) => s.idx === 60)).toEqual({ name: "OI SURGE", dir: 1, idx: 60 });
    const flush = [...calm, bar(60, 99.5, 900, 100)];
    expect(detectOiSignals(flush, flush.length).find((s) => s.idx === 60)).toEqual({ name: "OI FLUSH", dir: 1, idx: 60 });
  });

  test("is silent without open interest", () => {
    const bars = Array.from({ length: 80 }, (_, i) => bar(i, 100 + i));
    expect(detectOiSignals(bars, bars.length)).toEqual([]);
  });

  test("finds a higher high on falling OI, stamped after the swing is confirmed", () => {
    const closes = [...Array.from({ length: 8 }, (_, i) => 100 + i), ...Array.from({ length: 8 }, (_, i) => 107 - i), ...Array.from({ length: 10 }, (_, i) => 100 + i * 1.2), ...Array.from({ length: 8 }, (_, i) => 110 - i)];
    const bars = closes.map((c, i) => bar(i, c, i < 12 ? 2000 : 1500));
    const div = detectOiSignals(bars, bars.length).find((s) => s.name === "OI DIV");
    expect(div?.dir).toBe(-1);
    expect(div!.idx).toBeGreaterThan(20);
  });

  test("does not repaint with more bars", () => {
    const bars = Array.from({ length: 200 }, (_, i) => bar(i, 100 + Math.sin(i / 5) * 3, 1000 + Math.cos(i / 7) * 50 + (i === 120 ? 400 : 0)));
    const key = (s: { name: string; dir: number; idx: number }) => `${s.name}${s.dir}@${s.idx}`;
    expect(detectOiSignals(bars, 200).filter((s) => s.idx < 150).map(key)).toEqual(detectOiSignals(bars, 150).map(key));
  });
});
