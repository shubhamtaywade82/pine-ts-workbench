import React from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "bun:test";
import type { Wall, WallFrame } from "@/lib/depth-walls";
import { diffWalls, type TrackedWall } from "./use-binance-live";
import {
  aggregateOrderBook, autoBookStep, autoLadderBin, binOptions, buildIntraBarPath, buildSession, computeAllFvgZones, createRng, ensureBars,
  restoreSnapshot, stepBar, syncOrderBookSnap,
} from "./terminal-simulation";
import { TerminalOrderBook } from "./terminal-dom-panel";
import { getFormingValues } from "./terminal-overlay-painter";
import { fmtAge, fmtP, fmtS, fmtT, hexRGB, mixHex, rgba, tickDecimals } from "./terminal-formatters";
import { BASE_BIN, SESSION_BARS, START_PLAY, type Bar } from "./terminal-types";

describe("SMC Terminal Simulation", () => {
  it("generates deterministic random values for the same seed", () => {
    const rng1 = createRng(1337);
    const rng2 = createRng(1337);
    const vals1 = [rng1(), rng1(), rng1()];
    const vals2 = [rng2(), rng2(), rng2()];
    expect(vals1).toEqual(vals2);
  });

  it("builds an initial session with correct bars and state", () => {
    const session = buildSession(0, 5);
    expect(session.bars.length).toBeGreaterThanOrEqual(SESSION_BARS - 1);
    expect(session.playhead).toBe(START_PLAY);
    expect(session.book.size).toBeGreaterThan(0);
    expect(session.snaps.length).toBe(session.bars.length);
  });

  it("steps bars and records intra-bar path and order book snapshots", () => {
    const session = buildSession(0, 5);
    const initialLen = session.bars.length;
    stepBar(session, initialLen);
    expect(session.bars.length).toBe(initialLen + 1);
    const lastBar = session.bars[session.bars.length - 1];
    expect(lastBar.path.length).toBe(12);
    expect(lastBar.path[0]).toBe(lastBar.o);
    expect(lastBar.path[11]).toBe(lastBar.c);
    expect(session.snaps[initialLen]).toBeDefined();
  });

  it("ensures target bar count is generated monotonically", () => {
    const session = buildSession(0, 5);
    ensureBars(session, 260);
    expect(session.bars.length).toBeGreaterThanOrEqual(261);
  });

  it("restores order book and bigs snapshot to a specific historical frame", () => {
    const session = buildSession(0, 5);
    restoreSnapshot(session, 100);
    const snap100 = session.snaps[100];
    expect(session.book.size).toBe(snap100.length);
  });

  it("aggregates order book correctly into custom bin sizes", () => {
    const snaps: [number, number][][] = [
      [[Math.round(74.0 / BASE_BIN), 100], [Math.round(74.05 / BASE_BIN), 200]],
    ];
    const agg01 = aggregateOrderBook(snaps, 0.1);
    expect(agg01.length).toBe(1);
    const total = [...agg01[0].values()].reduce((sum, v) => sum + v, 0);
    expect(total).toBe(300);
  });

  it("shows only walls that stand out from the median and have rested long enough", () => {
    const session = buildSession(0, 5);
    const book = new Map<number, number>();
    for (let k = 0; k < 20; k++) book.set(7400 + k, 100);
    book.set(7410, 2500);
    syncOrderBookSnap(session, book, 0);
    const f = Math.floor(session.playhead);
    expect(session.snaps[f].length).toBe(20);
    expect(session.bigsSnap[f]).toHaveLength(0);
    syncOrderBookSnap(session, book, 11_000);
    expect(session.bigsSnap[f]).toHaveLength(1);
    expect(session.bigsSnap[f][0].size).toBe(2500);
  });

  it("marks walls already resting at connect as inherited, and later ones as new", () => {
    const session = buildSession(0, 5);
    const book = new Map<number, number>();
    for (let k = 0; k < 20; k++) book.set(7400 + k, 100);
    book.set(7410, 2500);
    syncOrderBookSnap(session, book, 0);
    book.set(7415, 2500);
    syncOrderBookSnap(session, book, 11_000);
    syncOrderBookSnap(session, book, 22_000);
    const walls = session.bigsSnap[Math.floor(session.playhead)];
    expect(walls.find((w) => w.idx === 7410)?.inherited).toBe(true);
    expect(walls.find((w) => w.idx === 7415)?.inherited).toBe(false);
  });

  it("drops a wall's age when it leaves the book", () => {
    const session = buildSession(0, 5);
    const book = new Map<number, number>();
    for (let k = 0; k < 20; k++) book.set(7400 + k, 100);
    book.set(7410, 2500);
    syncOrderBookSnap(session, book, 0);
    book.set(7410, 100);
    syncOrderBookSnap(session, book, 6_000);
    book.set(7410, 2500);
    syncOrderBookSnap(session, book, 12_000);
    expect(session.bigsSnap[Math.floor(session.playhead)]).toHaveLength(0);
  });

  it("computes FVG zones across confirmed bars", () => {
    const bars: Bar[] = [
      { t: 1000, o: 100, h: 101, l: 99, c: 100.5, v: 1000, buyR: 0.5, path: [100, 100.5] },
      { t: 2000, o: 101, h: 105, l: 101, c: 104, v: 2000, buyR: 0.8, path: [101, 104] },
      { t: 3000, o: 104, h: 106, l: 102.5, c: 105, v: 1500, buyR: 0.6, path: [104, 105] },
    ];
    const zones = computeAllFvgZones(bars);
    expect(zones.length).toBe(1);
    expect(zones[0].side).toBe("bull");
    expect(zones[0].lo).toBe(101);
    expect(zones[0].hi).toBe(102.5);
  });

  it("animates forming bar smoothly along intra-bar path with 0.05 step waypoints", () => {
    const session = buildSession(0, 5);
    const lastIdx = session.bars.length - 1;
    const last = session.bars[lastIdx];
    last.o = 74.0;
    last.c = 74.5;
    last.h = 74.8;
    last.l = 73.8;
    last.path = buildIntraBarPath({ o: 74.0, c: 74.5, h: 74.8, l: 73.8 });

    session.playhead = lastIdx;
    const fvStart = getFormingValues(session);
    expect(fvStart.cur).toBe(74.0);

    session.playhead = lastIdx + 1;
    const fvEnd = getFormingValues(session);
    expect(fvEnd.cur).toBe(74.5);
    expect(fvEnd.h).toBe(74.8);
    expect(fvEnd.l).toBe(73.8);

    session.playhead = lastIdx + 0.5;
    const fvMid = getFormingValues(session);
    expect(fvMid.cur).toBeGreaterThanOrEqual(73.8);
    expect(fvMid.cur).toBeLessThanOrEqual(74.8);
  });
});

describe("SMC Terminal Formatters", () => {
  it("formats prices to two decimals", () => {
    expect(fmtP(74.5)).toBe("74.50");
    expect(tickDecimals(0.01)).toBe(2);
    expect(tickDecimals(0.1)).toBe(1);
    expect(tickDecimals(0.001)).toBe(3);
    expect(tickDecimals(1)).toBe(0);
    expect(fmtP(123.456)).toBe("123.46");
  });

  it("formats volume sizes with k suffix when >= 1000", () => {
    expect(fmtS(500)).toBe("500");
    expect(fmtS(1250)).toBe("1.3k");
    expect(fmtS(12400)).toBe("12.4k");
    expect(fmtS(12.46)).toBe("12.5");
    expect(fmtS(0.0031)).toBe("0.003");
  });

  it("formats timestamps into HH:MM", () => {
    const time = new Date(2026, 0, 1, 14, 30).getTime();
    expect(fmtT(time)).toBe("14:30");
  });

  it("formats bar age based on timeframe", () => {
    expect(fmtAge(0, 5)).toBe("<1m");
    expect(fmtAge(6, 5)).toBe("30m");
    expect(fmtAge(24, 5)).toBe("2.0h");
    expect(fmtAge(45, 1 / 60)).toBe("45s");
  });

  it("converts hex to RGB and rgba strings", () => {
    expect(hexRGB("#19E3B1")).toEqual([25, 227, 177]);
    expect(rgba("#19E3B1", 0.5)).toBe("rgba(25,227,177,0.5)");
    expect(mixHex("#000000", "#FFFFFF", 0.5)).toBe("#808080");
  });
});

describe("diffWalls", () => {
  const wall = (price: number, status: "holding" | "tested" | "removed", side: "bid" | "ask" = "bid"): Wall => ({
    side, price, quantity: 1000, notional: 1000 * price, observedSince: 0, status,
  });
  const frame = (bids: Wall[], mid = 74): WallFrame => ({
    mid, bid: undefined, ask: undefined, bids, asks: [], searchedPct: 1, clippedByCoverage: false,
  });

  it("emits wall, held, pull, then brk when price crosses a vanished wall", () => {
    const tracked = new Map<string, TrackedWall>();
    expect(diffWalls(tracked, frame([wall(73.5, "holding")])).map((e) => e.type)).toEqual(["wall"]);
    expect(diffWalls(tracked, frame([wall(73.5, "tested")])).map((e) => e.type)).toEqual(["held"]);
    expect(diffWalls(tracked, frame([wall(73.5, "removed")])).map((e) => e.type)).toEqual(["pull"]);
    expect(diffWalls(tracked, frame([], 73.4)).map((e) => e.type)).toEqual(["brk"]);
  });

  it("stays silent when a wall merely drops out of the top list", () => {
    const tracked = new Map<string, TrackedWall>();
    diffWalls(tracked, frame([wall(73.5, "holding")]));
    expect(diffWalls(tracked, frame([], 74))).toEqual([]);
  });
});

describe("TerminalOrderBook", () => {
  it("renders mid/last price headers, order book column headers, and depth rows", () => {
    const session = buildSession(0, 5);
    const html = renderToString(React.createElement(TerminalOrderBook, {
      state: session,
      curPrice: 74.25,
      binSize: 0.05,
    }));

    expect(html).toContain(">Mid<");
    expect(html).toContain(">Last<");
    expect(html).toContain("TOTAL");
    expect(html).toContain("SIZE");
    expect(html).toContain("BID");
    expect(html).toContain("ASK");
  });

  it("offers whole-tick grouping steps scaled to the symbol", () => {
    expect(binOptions(0.01)).toEqual([0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1]);
    expect(binOptions(0.01, 59600)).toContain(50);
  });

  it("should size the ladder bin to the symbol's recent bar range, so a higher timeframe gets a coarser bin", () => {
    const withRange = (price: number, range: number) => ({
      ...buildSession(0, 5), tick: 0.01,
      bars: Array.from({ length: 20 }, (_, i) => ({ t: i, o: price, h: price + range / 2, l: price - range / 2, c: price, v: 1, buyR: 0.5, path: [price, price] })),
    });
    const sol5m = autoLadderBin(withRange(72, 0.3), 20);
    const sol1h = autoLadderBin(withRange(72, 1.2), 20);
    const btc1h = autoLadderBin(withRange(90_000, 600), 20);
    expect(sol5m).toBe(0.05);
    expect(sol1h).toBe(0.2);
    expect(btc1h).toBe(100);
    expect(binOptions(0.01, 90_000)).toContain(btc1h);
  });

  it("picks a grouping that keeps the book readable on cheap and expensive symbols", () => {
    expect(autoBookStep(0.01, 71.7)).toBe(0.01);
    expect(autoBookStep(0.01, 59600)).toBe(10);
  });
});
