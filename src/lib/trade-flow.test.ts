import { describe, expect, test } from "bun:test";
import {
  easeProgress,
  FlowScale,
  nextParticles,
  particleFrame,
  RUN_MS,
  TradeFlowBatcher,
  tradeSeed,
  type FlowParticle,
  type TradeBatch,
} from "./trade-flow";
import { FlowCauses, probeSeed, type CauseInput, type FlowSeed } from "./flow-causes";

describe("TradeFlowBatcher", () => {
  test("merges same key and aggressor within the window", () => {
    const batcher = new TradeFlowBatcher(150);
    batcher.add({ key: 10, aggressor: "buy", quantity: 2.5, at: 100 });
    batcher.add({ key: 10, aggressor: "buy", quantity: 3.5, at: 200 });

    expect(batcher.drain(200)).toEqual([]);
    expect(batcher.drain(250)).toEqual([
      { key: 10, aggressor: "buy", quantity: 6.0, at: 100 },
    ]);
    expect(batcher.drain(300)).toEqual([]);
  });

  test("splits across keys and sides within the same time window", () => {
    const batcher = new TradeFlowBatcher(150);
    batcher.add({ key: 10, aggressor: "buy", quantity: 1, at: 100 });
    batcher.add({ key: 10, aggressor: "sell", quantity: 2, at: 110 });
    batcher.add({ key: 11, aggressor: "buy", quantity: 3, at: 120 });

    const drained = batcher.drain(270);
    expect(drained).toHaveLength(3);
    expect(drained).toContainEqual({ key: 10, aggressor: "buy", quantity: 1, at: 100 });
    expect(drained).toContainEqual({ key: 10, aggressor: "sell", quantity: 2, at: 110 });
    expect(drained).toContainEqual({ key: 11, aggressor: "buy", quantity: 3, at: 120 });
  });

  test("splits across time windows for the same key and side", () => {
    const batcher = new TradeFlowBatcher(150);
    batcher.add({ key: 20, aggressor: "buy", quantity: 4, at: 100 });
    batcher.add({ key: 20, aggressor: "buy", quantity: 5, at: 300 });

    const firstDrain = batcher.drain(260);
    expect(firstDrain).toEqual([
      { key: 20, aggressor: "buy", quantity: 4, at: 100 },
    ]);

    expect(batcher.drain(350)).toEqual([]);
    expect(batcher.drain(460)).toEqual([
      { key: 20, aggressor: "buy", quantity: 5, at: 300 },
    ]);
  });

  test("ignores non-positive and non-finite quantities", () => {
    const batcher = new TradeFlowBatcher(150);
    batcher.add({ key: 5, aggressor: "buy", quantity: 0, at: 100 });
    batcher.add({ key: 5, aggressor: "buy", quantity: -10, at: 100 });
    batcher.add({ key: 5, aggressor: "buy", quantity: Number.NaN, at: 100 });
    expect(batcher.drain(300)).toEqual([]);
  });
});

const trade = (key: number, quantity: number, side: "bid" | "ask" = "ask"): FlowSeed => ({ key, kind: "trade", side, quantity });
const particle = (id: number, key: number, startedAt: number, kind: FlowParticle["kind"] = "trade"): FlowParticle =>
  ({ id, key, kind, side: "ask", quantity: 10, startedAt });

describe("tradeSeed", () => {
  test("maps buy prints to the ask side and sell prints to the bid side", () => {
    const buy: TradeBatch = { key: 1, aggressor: "buy", quantity: 2, at: 0 };
    expect(tradeSeed(buy).side).toBe("ask");
    expect(tradeSeed({ ...buy, aggressor: "sell" }).side).toBe("bid");
  });
});

describe("nextParticles", () => {
  test("skips tiny trades below minQuantity", () => {
    const particles = nextParticles([], [trade(1, 0.1), trade(2, 5, "bid")], { now: 1000, minQuantity: 1.0 });
    expect(particles).toHaveLength(1);
    expect(particles[0]?.key).toBe(2);
    expect(particles[0]?.quantity).toBe(5.0);
  });

  test("drops oldest particles when exceeding maxParticles cap", () => {
    const existing = Array.from({ length: 38 }, (_, i) => particle(i, i, 1000));
    const seeds = [100, 101, 102, 103].map((key) => trade(key, 3, "bid"));
    const result = nextParticles(existing, seeds, { now: 1000, maxParticles: 40 });
    expect(result).toHaveLength(40);
    expect(result[0]?.id).toBe(2);
    expect(result[result.length - 1]?.key).toBe(103);
  });

  test("removes finished particles by each kind's own duration", () => {
    const now = 10_000;
    const existing = [
      particle(1, 1, now - RUN_MS.trade - 50),
      particle(2, 2, now - RUN_MS.trade / 2),
      particle(3, 3, now - RUN_MS.probe - 1, "probe"),
    ];
    expect(nextParticles(existing, [], { now }).map((p) => p.id)).toEqual([2]);
  });

  test("does not stack a second probe or pull on a row that already has one alive", () => {
    const alive = [particle(1, 7, 1000, "probe")];
    const seeds: FlowSeed[] = [
      { key: 7, kind: "probe", side: "ask", quantity: 5 },
      { key: 7, kind: "trade", side: "ask", quantity: 5 },
    ];
    expect(nextParticles(alive, seeds, { now: 1100 }).map((p) => p.kind)).toEqual(["probe", "trade"]);
  });

  test("caps pulls alive at once but still lets trades and probes through", () => {
    const pulls = Array.from({ length: 6 }, (_, key): FlowSeed => ({ key, kind: "pull", side: "ask", quantity: 5 }));
    const result = nextParticles([], [...pulls, trade(99, 5), { key: 50, kind: "probe", side: "ask", quantity: 5 }], { now: 0 });
    expect(result.filter((p) => p.kind === "pull")).toHaveLength(4);
    expect(result.map((p) => p.kind).slice(-2)).toEqual(["trade", "probe"]);
  });

  test("never noise-filters a probe, whose size is the wall and not a print", () => {
    const probe: FlowSeed = { key: 7, kind: "probe", side: "ask", quantity: 0.01 };
    expect(nextParticles([], [probe], { now: 0, minQuantity: 5 })).toHaveLength(1);
  });
});

describe("probeSeed", () => {
  const rows = {
    bids: [{ key: 8, quantity: 40 }, { key: 6, quantity: 90 }, { key: -5, quantity: 500 }],
    asks: [{ key: 11, quantity: 10 }, { key: 12, quantity: 80 }, { key: 40, quantity: 900 }],
  };

  test("leans an up-move on the biggest ask in reach, ignoring far and tiny rows", () => {
    expect(probeSeed({ up: true, closeKey: 10 }, rows)).toEqual({ key: 12, kind: "probe", side: "ask", quantity: 80 });
  });

  test("leans a down-move on the biggest bid in reach", () => {
    expect(probeSeed({ up: false, closeKey: 8 }, rows)).toEqual({ key: 6, kind: "probe", side: "bid", quantity: 90 });
  });

  test("stays quiet when nothing is in reach", () => {
    expect(probeSeed({ up: true, closeKey: 10 }, { bids: [], asks: [] })).toBeUndefined();
  });
});

describe("FlowCauses", () => {
  const base: CauseInput = { bucketLabel: "0.05", closeKey: 10, lastPrice: 10.02, pulled: new Map(), bids: [], asks: [{ key: 12, quantity: 80 }] };

  test("a new pull above price is an ask-side pull and one below is bid-side", () => {
    const causes = new FlowCauses();
    causes.observe(base);
    const seeds = causes.observe({ ...base, pulled: new Map([[12, 30], [8, 20]]) });
    expect(seeds).toEqual([
      { key: 12, kind: "pull", side: "ask", quantity: 30 },
      { key: 8, kind: "pull", side: "bid", quantity: 20 },
    ]);
  });

  test("only the growth in pulled size counts and far-away pulls are ignored", () => {
    const causes = new FlowCauses();
    causes.observe({ ...base, pulled: new Map([[12, 30]]) });
    const seeds = causes.observe({ ...base, pulled: new Map([[12, 35], [90, 50]]) });
    expect(seeds).toEqual([{ key: 12, kind: "pull", side: "ask", quantity: 5 }]);
  });

  test("a close that moves up into reach of an ask probes it", () => {
    const causes = new FlowCauses();
    causes.observe({ ...base, closeKey: 9, lastPrice: 9.98 });
    expect(causes.observe(base)).toEqual([{ key: 12, kind: "probe", side: "ask", quantity: 80 }]);
  });

  test("two ticks the same way inside a row probe, a bounce does not", () => {
    const causes = new FlowCauses();
    const at = (lastPrice: number) => causes.observe({ ...base, lastPrice });
    at(10.01);
    expect(at(10.02)).toEqual([]);
    expect(at(10.03)).toEqual([{ key: 12, kind: "probe", side: "ask", quantity: 80 }]);
    expect(at(10.02)).toEqual([]);
    expect(at(10.03)).toEqual([]);
  });

  test("emits nothing on the first look or across a row-width change", () => {
    const causes = new FlowCauses();
    expect(causes.observe({ ...base, pulled: new Map([[12, 30]]) })).toEqual([]);
    expect(causes.observe({ ...base, bucketLabel: "0.10", closeKey: 5, pulled: new Map([[12, 99]]) })).toEqual([]);
  });
});

describe("particleFrame and easeProgress", () => {
  const sampleParticle: FlowParticle = { id: 99, key: 42, kind: "trade", side: "ask", quantity: 16, startedAt: 1000 };

  test("runs for its kind's duration, then is done", () => {
    expect(particleFrame(sampleParticle, 1000)).toMatchObject({ phase: "run", progress: 0 });
    const mid = particleFrame(sampleParticle, 1000 + RUN_MS.trade / 2);
    expect(mid.phase).toBe("run");
    expect(mid.progress).toBeGreaterThan(0);
    expect(mid.progress).toBeLessThan(1);
    expect(particleFrame(sampleParticle, 1000 + RUN_MS.trade)).toMatchObject({ phase: "done", progress: 1 });
  });

  test("a probe finishes sooner than a trade", () => {
    const probe = { ...sampleParticle, kind: "probe" as const };
    expect(particleFrame(probe, 1000 + RUN_MS.probe).phase).toBe("done");
    expect(particleFrame(sampleParticle, 1000 + RUN_MS.probe).phase).toBe("run");
  });

  test("scales radius with sqrt(quantity / referenceQuantity) and clamps", () => {
    // 16 / 16 = 1 -> sqrt(1) = 1
    const unitScale = particleFrame(sampleParticle, 1000, 16).radiusScale;
    expect(unitScale).toBe(1);

    // 16 / 4 = 4 -> sqrt(4) = 2
    const doubleScale = particleFrame(sampleParticle, 1000, 4).radiusScale;
    expect(doubleScale).toBe(2);

    // Clamps to max 2.5
    const largeScale = particleFrame(sampleParticle, 1000, 0.01).radiusScale;
    expect(largeScale).toBe(2.5);

    // Clamps to min 0.25
    const smallScale = particleFrame(sampleParticle, 1000, 10_000).radiusScale;
    expect(smallScale).toBe(0.25);
  });

  test("easing is strictly monotonic on [0, 1]", () => {
    expect(easeProgress(0)).toBe(0);
    expect(easeProgress(1)).toBe(1);

    let previous = -1;
    for (let step = 0; step <= 100; step++) {
      const t = step / 100;
      const current = easeProgress(t);
      expect(current).toBeGreaterThanOrEqual(previous);
      previous = current;
    }
  });
});

describe("FlowScale", () => {
  const batch = (quantity: number) => ({ key: 1, aggressor: "buy" as const, quantity, at: 0 });

  test("should have no thresholds before any batch is seen", () => {
    expect(new FlowScale().thresholds()).toBeUndefined();
  });

  test("should derive the noise cutoff and size reference from recent batches", () => {
    const scale = new FlowScale();
    scale.observe([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(batch));
    expect(scale.thresholds()).toEqual({ minQuantity: 1.5, referenceQuantity: 10 });
  });

  test("should keep only the most recent samples", () => {
    const scale = new FlowScale();
    scale.observe(Array.from({ length: 300 }, () => batch(1000)));
    scale.observe(Array.from({ length: 200 }, () => batch(1)));
    expect(scale.thresholds()?.referenceQuantity).toBe(1);
  });
});
