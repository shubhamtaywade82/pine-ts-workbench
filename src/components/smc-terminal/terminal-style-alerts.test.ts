import { describe, expect, test } from "bun:test";
import { EMPTY_STYLE_TRACKER, stepStyle, styleStateOf, type StyleState, type StyleTracker } from "./terminal-style-alerts";
import type { MtfRow } from "./use-multi-timeframe-bias";

const run = (states: StyleState[]): Array<{ from: StyleState; to: StyleState } | undefined> => {
  let tracker: StyleTracker = EMPTY_STYLE_TRACKER;
  return states.map((s) => { const r = stepStyle(tracker, s); tracker = r.tracker; return r.change; });
};

describe("trading style alignment", () => {
  test("is aligned only when entry and context share a directional bias", () => {
    const rows: MtfRow[] = [{ interval: "15m", bias: "BEARISH", agree: 3, total: 4 }, { interval: "1h", bias: "BEARISH", agree: 3, total: 4 }, { interval: "4h", bias: "RANGE", agree: 1, total: 4 }];
    expect(styleStateOf(rows, "15m", "1h")).toBe("BEARISH");
    expect(styleStateOf(rows, "1h", "4h")).toBe("NONE");
    expect(styleStateOf(rows, "5m", "15m")).toBeUndefined();
  });

  test("treats the first confirmed state as a baseline and reports later changes once they hold for two reads", () => {
    expect(run(["NONE", "NONE", "BULLISH", "BULLISH", "BULLISH", "NONE", "NONE"])).toEqual([
      undefined, undefined, undefined, { from: "NONE", to: "BULLISH" }, undefined, undefined, { from: "BULLISH", to: "NONE" },
    ]);
  });

  test("ignores a one-read flicker", () => {
    expect(run(["BEARISH", "BEARISH", "NONE", "BEARISH", "NONE", "BEARISH"]).filter(Boolean)).toEqual([]);
  });
});
