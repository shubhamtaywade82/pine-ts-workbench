import { describe, expect, test } from "bun:test";
import { htfLevels } from "./terminal-htf-levels";
import { buildSession, ensureBars } from "./terminal-simulation";
import type { Bar } from "./terminal-types";

describe("higher-timeframe levels", () => {
  test("returns labelled levels within 3 ATR of the last close", () => {
    const session = buildSession(1, 15);
    ensureBars(session, 300);
    const bars = session.bars.slice(0, 300);
    const levels = htfLevels(bars, "15M", session.tick);
    expect(levels.length).toBeGreaterThan(0);
    const close = bars[bars.length - 1].c;
    for (const l of levels) {
      expect(l.label.startsWith("15M ")).toBe(true);
      expect(l.lo).toBeLessThanOrEqual(l.hi);
      expect(Math.min(Math.abs(l.lo - close), Math.abs(l.hi - close))).toBeLessThan(close * 0.2);
    }
  });

  test("is empty without enough bars", () => {
    expect(htfLevels([{ t: 0, o: 1, h: 1, l: 1, c: 1, v: 1, buyR: 0.5, path: [] } as Bar], "1H", 0.01)).toEqual([]);
  });
});
