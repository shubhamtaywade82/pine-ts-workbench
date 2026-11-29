import { describe, expect, it } from "bun:test";
import { buildAiSnapshot } from "./terminal-ai-snapshot";
import { computeMarketContext } from "./terminal-market-context";
import { buildSession, ensureBars } from "./terminal-simulation";

function session() {
  const state = buildSession(0, 5);
  ensureBars(state, 230);
  state.playhead = 229.5;
  return state;
}

describe("AI snapshot", () => {
  it("is compact, numeric and free of NaN", () => {
    const state = session();
    const price = state.bars[229].c;
    const context = computeMarketContext(state.bars, 229);
    const snapshot = buildAiSnapshot({ symbol: "SOLUSDT", state, price, context, mtf: [{ interval: "5m", bias: "BULLISH", agree: 3, total: 4 }] });
    const json = JSON.stringify(snapshot);
    expect(json.length).toBeLessThan(4000);
    expect(json).not.toContain("NaN");
    expect(snapshot.timeframe).toBe("5m");
    expect(snapshot.bias?.label).toBe(context?.bias);
    expect(snapshot.levelsAbove.length).toBeLessThanOrEqual(4);
  });

  it("includes the plan only when it is valid", () => {
    const state = session();
    const price = state.bars[229].c;
    state.plan = { side: "long", entry: price, stop: price - 1, target: price + 2 };
    expect(buildAiSnapshot({ symbol: "SOLUSDT", state, price, mtf: [] }).plan?.rr).toBeCloseTo(2, 1);
    state.plan = { side: "long", entry: price, stop: price + 1, target: price + 2 };
    expect(buildAiSnapshot({ symbol: "SOLUSDT", state, price, mtf: [] }).plan).toBeUndefined();
  });

  it("only reports signals from the last few bars, newest first", () => {
    const state = session();
    const snapshot = buildAiSnapshot({ symbol: "SOLUSDT", state, price: state.bars[229].c, mtf: [] });
    const ages = snapshot.recentSignals.map((s) => s.barsAgo);
    expect(ages.every((a) => a >= 0 && a < 12)).toBe(true);
    expect([...ages].sort((a, b) => a - b)).toEqual(ages);
  });

  it("states which side of price each level is on, so the model does not have to", () => {
    const state = session();
    const price = state.bars[229].c;
    const { facts } = buildAiSnapshot({ symbol: "SOLUSDT", state, price, mtf: [{ interval: "5m", bias: "BULLISH", agree: 3, total: 4 }, { interval: "1h", bias: "RANGE", agree: 1, total: 4 }] });
    expect(facts.some((f) => f.includes("above price"))).toBe(true);
    expect(facts.some((f) => f.includes("below price"))).toBe(true);
    expect(facts.find((f) => f.startsWith("Timeframes"))).toBe("Timeframes: bullish on 5m; range on 1h.");
    expect(facts.some((f) => f.startsWith("Plan"))).toBe(false);
  });

  it("describes where a plan's stop sits against the structure", () => {
    const state = session();
    const price = state.bars[229].c;
    state.plan = { side: "long", entry: price, stop: price - 1, target: price + 2 };
    const { facts } = buildAiSnapshot({ symbol: "SOLUSDT", state, price, mtf: [] });
    expect(facts.some((f) => f.startsWith("Plan: long"))).toBe(true);
    expect(facts.some((f) => f.startsWith("Stop ") || f.startsWith("No structural level"))).toBe(true);
  });
});
