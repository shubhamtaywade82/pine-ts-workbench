import { describe, expect, it } from "bun:test";
import { heavyBands, thinBinShare, type FlowBar, type VolumeProfileResult } from "./flowread-profile";
import {
  DEFAULT_LIQUIDITY_RUN_RULES as RULES, detectLiquidityRuns, findRoads, netRewardRisk, roadBook, runNetBps,
  type Road,
} from "./liquidity-run";

const BAR_MS = 900_000;
const COST = 10;

type Ohlc = readonly [o: number, h: number, l: number, c: number, v?: number];
const toBars = (rows: readonly Ohlc[]): FlowBar[] =>
  rows.map(([o, h, l, c, v = 100], i) => ({ t: i * BAR_MS, o, h, l, c, v, buyR: 0.5 }));

const zone = (low: number, n: number): Ohlc[] =>
  Array.from({ length: n }, (_, i) => (i % 2 === 0 ? [low + 0.2, low + 0.8, low + 0.2, low + 0.8] : [low + 0.8, low + 0.8, low + 0.2, low + 0.2]) as Ohlc);

/** 15m bars: busy at 104–105, a fast thin drop, then busy at 100–101 where price now sits. */
const HISTORY: readonly Ohlc[] = [
  ...zone(104, 30),
  [104.2, 104.2, 103.2, 103.2, 5], [103.2, 103.2, 102.2, 102.2, 5], [102.2, 102.2, 101.2, 101.2, 5], [101.2, 101.2, 100.6, 100.6, 5],
  ...zone(100, 30),
];

const longRoad = (): { road: Road; atr: number } => {
  const result = detectLiquidityRuns(toBars(HISTORY), HISTORY.length, { costBps: COST });
  return { road: result.watching.find((r) => r.dir === 1)!, atr: result.atr };
};
const { road, atr } = longRoad();
const E = road.edge;
const TARGET = road.jam - RULES.targetFrontRunAtr * atr;

const BREAK: Ohlc = [E - 0.2, E + 0.6, E - 0.25, E + 0.55];
const RETEST_HOLD: Ohlc = [E + 0.55, E + 0.6, E + 0.05, E + 0.5];
const WIN: Ohlc = [E + 0.5, TARGET + 0.1, E + 0.45, TARGET];

const run = (tail: readonly Ohlc[], costBps = COST) => {
  const bars = toBars([...HISTORY, ...tail]);
  return detectLiquidityRuns(bars, bars.length, { costBps });
};
const only = (tail: readonly Ohlc[], costBps = COST) => {
  const { setups } = run(tail, costBps);
  expect(setups.length).toBe(1);
  return setups[0]!;
};

describe("volume bands and roads", () => {
  const bins = [10, 10, 1, 1, 1, 10].map((volume, i) => ({ price: 100.5 + i, low: 100 + i, high: 101 + i, volume, buyVolume: 0, sellVolume: 0 }));
  const profile: VolumeProfileResult = { bins, totalVolume: 33, poc: 100.5, vah: 106, val: 100, hvns: [], lvns: [] };

  it("should merge neighbouring high-volume bins into one band with edges", () => {
    expect(heavyBands(profile)).toEqual([{ low: 100, high: 102 }, { low: 105, high: 106 }]);
    expect(thinBinShare(profile, { low: 102, high: 105 })).toBe(1);
  });

  it("should open a road in both directions between two bands", () => {
    const roads = findRoads(profile, 1);
    expect(roads.map((r) => [r.dir, r.edge, r.jam])).toEqual([[1, 102, 105], [-1, 105, 102]]);
  });

  it("should ignore a road narrower than the minimum ATR width", () => {
    expect(findRoads(profile, 4)).toEqual([]);
  });
});

describe("liquidity run state machine", () => {
  it("should watch the road from the band price sits in", () => {
    expect(road.edge).toBeGreaterThan(100.5);
    expect(road.edge).toBeLessThan(101.5);
    expect(road.jam).toBeGreaterThan(103.5);
    expect(road.thinShare).toBeGreaterThanOrEqual(RULES.minThinShare);
  });

  it("should wait in BREAK, then RETEST, and trigger on the hold", () => {
    expect(only([BREAK]).phase).toBe("BREAK");
    const touchedNoHold: Ohlc = [E + 0.55, E + 0.6, E + 0.05, E + 0.1];
    expect(only([BREAK, touchedNoHold]).phase).toBe("RETEST");
    const open = only([BREAK, RETEST_HOLD]);
    expect(open.phase).toBe("OPEN");
    expect(open.entry).toBe(E + 0.5);
    expect(open.stop).toBeCloseTo(E - RULES.stopBufferAtr * open.atr, 8);
    expect(open.target).toBeCloseTo(TARGET, 8);
    expect(open.netRr).toBeCloseTo(netRewardRisk(1, open.entry!, open.stop!, open.target, COST), 8);
  });

  it("should exit at the target", () => {
    const done = only([BREAK, RETEST_HOLD, WIN]);
    expect(done.end).toBe("TARGET");
    expect(done.exit).toBeCloseTo(TARGET, 8);
  });

  it("should put the stop below a pullback that dips under the edge but closes above it", () => {
    const deep: Ohlc = [E + 0.55, E + 0.6, E - 0.1, E + 0.5];
    const open = only([BREAK, deep]);
    expect(open.stop).toBeCloseTo(E - 0.1 - RULES.stopBufferAtr * open.atr, 8);
  });

  it("should drop the setup when price closes back inside before entry", () => {
    const done = only([BREAK, [E + 0.5, E + 0.5, E - 0.3, E - 0.2]]);
    expect(done.end).toBe("FAILED_RETEST");
    expect(done.triggerIdx).toBeUndefined();
  });

  it("should not chase a run that leaves without pulling back", () => {
    const far = E + (TARGET - E) * RULES.maxChaseShare + 0.1;
    expect(only([BREAK, [E + 0.6, far, E + 0.5, far]]).end).toBe("RAN_AWAY");
  });

  it("should expire a break that never retests", () => {
    const drift: Ohlc = [E + 0.6, E + 0.7, E + 0.5, E + 0.6];
    expect(only([BREAK, ...Array<Ohlc>(RULES.maxRetestBars).fill(drift)]).end).toBe("NO_RETEST");
  });

  it("should expire a retest that does not hold in time", () => {
    const weak: Ohlc = [E + 0.4, E + 0.5, E + 0.05, E + 0.1];
    expect(only([BREAK, ...Array<Ohlc>(RULES.maxHoldBars).fill(weak)]).end).toBe("NO_HOLD");
  });

  it("should refuse a trade that costs make too poor", () => {
    const done = only([BREAK, RETEST_HOLD], 100);
    expect(done.end).toBe("LOW_NET_RR");
    expect(done.netRr).toBeLessThan(RULES.minNetRr);
    expect(done.triggerIdx).toBeUndefined();
  });

  it("should count a bar touching stop and target as the stop", () => {
    const open = only([BREAK, RETEST_HOLD]);
    const both = only([BREAK, RETEST_HOLD, [E + 0.5, TARGET + 1, open.stop! - 0.1, E + 0.5]]);
    expect(both.end).toBe("STOP");
    expect(both.exit).toBeCloseTo(open.stop!, 8);
  });

  it("should fill a gap through the stop at the open", () => {
    const gap = only([BREAK, RETEST_HOLD, [E - 1, E - 0.9, E - 1.1, E - 1]]);
    expect(gap.end).toBe("STOP");
    expect(gap.exit).toBe(E - 1);
  });

  it("should cut a trade that closes back inside the band", () => {
    const back = only([BREAK, RETEST_HOLD, [E + 0.4, E + 0.5, E - 0.05, E - 0.02]]);
    expect(back.end).toBe("BACK_INSIDE");
    expect(back.exit).toBe(E - 0.02);
  });

  it("should close a trade that goes nowhere", () => {
    const drift: Ohlc = [E + 0.5, E + 0.6, E + 0.4, E + 0.5];
    const done = only([BREAK, RETEST_HOLD, ...Array<Ohlc>(RULES.maxTradeBars).fill(drift)]);
    expect(done.end).toBe("TIME");
  });

  it("should mirror for a short", () => {
    const flip = ([o, h, l, c, v]: Ohlc): Ohlc => [205 - o, 205 - l, 205 - h, 205 - c, v];
    const bars = toBars([...HISTORY, BREAK, RETEST_HOLD, WIN].map(flip));
    const { setups } = detectLiquidityRuns(bars, bars.length, { costBps: COST });
    expect(setups.length).toBe(1);
    expect(setups[0]!.dir).toBe(-1);
    expect(setups[0]!.end).toBe("TARGET");
    expect(setups[0]!.stop!).toBeGreaterThan(setups[0]!.entry!);
  });

  it("should not look past the closed-bar count", () => {
    const bars = toBars([...HISTORY, BREAK, RETEST_HOLD, WIN]);
    const cut = detectLiquidityRuns(bars, bars.length - 1, { costBps: COST });
    expect(cut.setups[0]!.phase).toBe("OPEN");
    expect(cut.setups[0]!.exit).toBeUndefined();
  });

  it("should stay silent without enough history", () => {
    const bars = toBars(HISTORY.slice(-40));
    const result = detectLiquidityRuns(bars, bars.length, { costBps: COST });
    expect(result.hasProfile).toBe(false);
    expect(result.setups).toEqual([]);
    expect(result.watching).toEqual([]);
  });

  it("should handle empty and flat input", () => {
    expect(detectLiquidityRuns([], 0, { costBps: COST }).setups).toEqual([]);
    const flat = toBars(Array<Ohlc>(80).fill([100, 100, 100, 100]));
    expect(detectLiquidityRuns(flat, flat.length, { costBps: COST }).setups).toEqual([]);
  });
});

describe("costs", () => {
  it("should take the round trip off a win and add it to a loss", () => {
    expect(runNetBps(1, 100, 101, 10)).toBeCloseTo(90);
    expect(runNetBps(-1, 100, 101, 10)).toBeCloseTo(-110);
    expect(netRewardRisk(1, 100, 99, 103, 20)).toBeCloseTo(280 / 120);
  });
});

describe("live book on the road", () => {
  const tick = 0.01;
  const bookOf = (roadSize: number, bandSize: number): Map<number, number> => {
    const book = new Map<number, number>();
    for (let idx = Math.round(road.band.low / tick); idx <= Math.round(road.jam / tick); idx++) {
      book.set(idx, idx * tick > road.edge ? roadSize : bandSize);
    }
    return book;
  };

  it("should call a road thin when it rests much less than the band behind it", () => {
    expect(roadBook(bookOf(1, 10), tick, road)!.isThin).toBe(true);
    expect(roadBook(bookOf(10, 10), tick, road)!.isThin).toBe(false);
  });

  it("should say nothing when the book does not reach the road", () => {
    const book = new Map([[Math.round(road.band.low / tick), 10], [Math.round(road.edge / tick), 10]]);
    expect(roadBook(book, tick, road)).toBeUndefined();
    expect(roadBook(new Map(), tick, road)).toBeUndefined();
  });
});
