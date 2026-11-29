import { describe, expect, test } from "bun:test";
import { barIndexAt } from "./terminal-liquidation-painter";
import type { Bar } from "./terminal-types";

describe("liquidation placement", () => {
  test("puts a timestamp in the bar that contains it", () => {
    const bars = [{ t: 0 }, { t: 300 }, { t: 600 }] as Bar[];
    expect(barIndexAt(bars, 0)).toBe(0);
    expect(barIndexAt(bars, 299)).toBe(0);
    expect(barIndexAt(bars, 450)).toBe(1);
    expect(barIndexAt(bars, 10_000)).toBe(2);
    expect(barIndexAt(bars, -1)).toBe(-1);
  });
});
