import { describe, expect, test } from "bun:test";
import { buildFocusFilter } from "./terminal-focus";
import type { Bar } from "./terminal-types";

describe("focus filter", () => {
  test("keeps zones within 3 ATR of the last close and drops farther ones", () => {
    const bars: Bar[] = Array.from({ length: 30 }, (_, i) => ({ t: i, o: 100, h: 100.5, l: 99.5, c: 100, v: 1, buyR: 0.5, path: [] }));
    const focus = buildFocusFilter(bars, bars.length);
    expect(focus.isNear(101, 102)).toBe(true);
    expect(focus.isNear(103.5, 104)).toBe(false);
    expect(focus.isNear(96.5, 97.5)).toBe(true);
    expect(focus.isNear(95, 96.9)).toBe(false);
    expect(focus.isNear(99, 101)).toBe(true);
    expect(focus.fromIdx).toBe(-10);
  });
});
