import { describe, expect, it } from "bun:test";
import { buildSession, ensureBars } from "./terminal-simulation";
import { computeKeyLevels, suggestPlan } from "./terminal-key-levels";
import { planMetrics, planWarnings, type TradePlan } from "./terminal-trade-plan";
import type { KeyLevels } from "./terminal-key-levels";

describe("trade plan", () => {
  it("sizes the position so a stop-out loses the chosen share of the account", () => {
    const m = planMetrics({ side: "long", entry: 100, stop: 98, target: 106 }, 10_000, 0.01, 0);
    expect(m.isValid).toBe(true);
    expect(m.riskAmount).toBe(100);
    expect(m.units).toBeCloseTo(50);
    expect(m.rr).toBeCloseTo(3);
  });

  it("lets fees shrink the reward-to-risk", () => {
    const free = planMetrics({ side: "long", entry: 100, stop: 98, target: 106 }, 10_000, 0.01, 0);
    const costly = planMetrics({ side: "long", entry: 100, stop: 98, target: 106 }, 10_000, 0.01, 20);
    expect(costly.netRr).toBeLessThan(free.rr);
    expect(costly.feeAmount).toBeGreaterThan(0);
  });

  it("handles shorts and rejects a stop on the wrong side", () => {
    expect(planMetrics({ side: "short", entry: 100, stop: 102, target: 94 }, 1000, 0.01, 0).rr).toBeCloseTo(3);
    const bad = planMetrics({ side: "long", entry: 100, stop: 101, target: 106 }, 1000, 0.01);
    expect(bad.isValid).toBe(false);
    expect(bad.problem).toContain("below entry");
  });

  it("finds levels on both sides of price, nearest first, and suggests a coherent plan", () => {
    const session = buildSession(0, 5);
    ensureBars(session, 230);
    const count = 230;
    const price = session.bars[count - 1].c;
    const levels = computeKeyLevels(session, count, price);
    expect(levels.atr).toBeGreaterThan(0);
    for (const l of levels.above) expect(l.price).toBeGreaterThan(price);
    for (const l of levels.below) expect(l.price).toBeLessThan(price);
    const sortedAbove = [...levels.above].sort((a, b) => a.distAtr - b.distAtr);
    expect(levels.above).toEqual(sortedAbove);
    const long = suggestPlan("long", price, levels);
    expect(long.stop).toBeLessThan(price);
    expect(long.target).toBeGreaterThan(price);
    const short = suggestPlan("short", price, levels);
    expect(short.stop).toBeGreaterThan(price);
    expect(short.target).toBeLessThan(price);
  });

  const levels: KeyLevels = {
    atr: 1,
    above: [{ label: "PDH", price: 103, isStructural: true, distPct: 3, distAtr: 3 }],
    below: [{ label: "Bid wall", price: 99.5, isStructural: false, distPct: -0.5, distAtr: -0.5 }],
  };

  it("warns about poor reward-to-risk, a wall behind the stop, and a level before the target", () => {
    const plan: TradePlan = { side: "long", entry: 100, stop: 99, target: 106 };
    const metrics = planMetrics(plan, 1000, 0.01);
    const text = planWarnings({ plan, metrics, levels, mtf: [], riskPercent: 1 }).join(" ");
    expect(text).toContain("Bid wall");
    expect(text).toContain("PDH");
    expect(text).not.toContain("break even");
  });

  it("flags a trade against the chart's read, an oversized risk and a tiny stop", () => {
    const plan: TradePlan = { side: "long", entry: 100, stop: 99.7, target: 100.5 };
    const metrics = planMetrics(plan, 1000, 0.01);
    const text = planWarnings({ plan, metrics, levels, context: { bias: "BEARISH", score: -0.5, agree: 3, total: 4, factors: [], efficiency: 0.5 }, mtf: [], riskPercent: 5 }).join(" ");
    expect(text).toContain("break even");
    expect(text).toContain("inside normal noise");
    expect(text).toContain("against the chart's own BEARISH");
    expect(text).toContain("5%");
  });

  it("says nothing for an invalid plan", () => {
    const plan: TradePlan = { side: "long", entry: 100, stop: 101, target: 106 };
    expect(planWarnings({ plan, metrics: planMetrics(plan, 1000, 0.01), levels, mtf: [], riskPercent: 1 })).toEqual([]);
  });

  it("warns when funding shows the plan's side is crowded", () => {
    const plan: TradePlan = { side: "long", entry: 100, stop: 98, target: 106 };
    const text = planWarnings({ plan, metrics: planMetrics(plan, 1000, 0.01), levels, mtf: [], riskPercent: 1, funding: 0.0008 }).join(" ");
    expect(text).toContain("longs are crowded");
    expect(planWarnings({ plan, metrics: planMetrics(plan, 1000, 0.01), levels, mtf: [], riskPercent: 1, funding: -0.0008 }).join(" ")).not.toContain("crowded");
  });
});
