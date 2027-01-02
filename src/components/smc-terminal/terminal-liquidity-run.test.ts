import { describe, expect, it } from "bun:test";
import { buildSession, ensureBars } from "./terminal-simulation";
import { PERP_ROUND_TRIP_COST_BPS, SPOT_ROUND_TRIP_COST_BPS, costBpsForScope, roundTripCostBps } from "./terminal-costs";
import { closedRuns, latestEnded, liquidityRunSignals, liquidityRunView, liquidityRunsFor } from "./terminal-liquidity-run";
import { collectSignals, evaluateLiquidityRuns } from "./terminal-signal-stats";
import { resolveOutcomes, type JournalEvent } from "./terminal-journal";
import { drawLiquidityRun } from "./terminal-liquidity-run-painter";
import { THEMES, type LabelHit } from "./terminal-types";

const sessions = [0, 1, 2, 3, 4, 5].map((seed) => {
  const state = buildSession(seed, 15);
  ensureBars(state, 898);
  state.playhead = 898;
  return state;
});

describe("venue costs", () => {
  it("should charge perpetuals their own rate", () => {
    expect(roundTripCostBps("spot")).toBe(SPOT_ROUND_TRIP_COST_BPS);
    expect(roundTripCostBps("perp")).toBe(PERP_ROUND_TRIP_COST_BPS);
    expect(costBpsForScope("SOLUSDT.P")).toBe(10);
    expect(costBpsForScope("SOLUSDT")).toBe(20);
  });

  it("should net a perpetual journal outcome at the perpetual rate", () => {
    const bars = Array.from({ length: 10 }, (_, i) => ({ t: i, o: 100, h: 100, l: 100, c: 100, v: 1, buyR: 0.5, path: [100] }));
    const event: JournalEvent = { id: "x", symbol: "SOLUSDT.P", tf: 5, kind: "LRLR", dir: 1, t: 0, price: 100, atr: 1, outcomes: {} };
    const [resolved] = resolveOutcomes([event], bars, bars.length, { symbol: "SOLUSDT.P", tf: 5 });
    expect(resolved!.outcomes[6]).toBeCloseTo(-10);
  });
});

describe("liquidity run on the terminal", () => {
  const total = sessions.reduce((sum, s) => sum + liquidityRunsFor(s.bars, 898, 10).setups.length, 0);

  it("should find setups on simulated sessions", () => {
    expect(total).toBeGreaterThan(0);
  });

  it("should never repaint: a shorter history agrees with a longer one", () => {
    for (const { bars } of sessions) {
      const full = liquidityRunsFor([...bars], 898, 10).setups;
      for (const cut of [300, 500, 700]) {
        const early = liquidityRunsFor([...bars], cut, 10).setups;
        expect(early.length).toBe(full.filter((s) => s.breakIdx < cut).length);
        early.forEach((setup, i) => {
          const later = full[i]!;
          expect([setup.dir, setup.breakIdx, setup.target]).toEqual([later.dir, later.breakIdx, later.target]);
          if (setup.triggerIdx !== undefined) expect(setup.triggerIdx).toBe(later.triggerIdx!);
          if (setup.phase === "DONE") expect(setup).toEqual(later);
        });
      }
    }
  });

  it("should never hold two unfinished setups on one side", () => {
    for (const { bars } of sessions) {
      const { setups } = liquidityRunsFor(bars, 898, 10);
      for (const dir of [1, -1] as const) {
        const side = setups.filter((s) => s.dir === dir);
        side.slice(1).forEach((s, i) => expect(s.breakIdx).toBeGreaterThan(side[i]!.endIdx!));
      }
    }
  });

  it("should report the setup that ended last, not the one that broke last", () => {
    const base = liquidityRunsFor(sessions[0]!.bars, 898, 10).setups[0]!;
    const older = { ...base, breakIdx: 10, endIdx: 60 };
    const newer = { ...base, breakIdx: 20, endIdx: 30 };
    expect(latestEnded([older, newer])).toBe(older);
    expect(latestEnded([{ ...base, endIdx: undefined }])).toBeUndefined();
  });

  it("should emit one collectSignals entry per triggered setup", () => {
    for (const { bars } of sessions) {
      const own = liquidityRunSignals(bars, 898, 10);
      const collected = collectSignals(bars, 898, false, 10).filter((s) => s.name === "LRLR");
      expect(collected).toEqual(own);
    }
  });

  it("should score only exited trades at their own stop and target", () => {
    for (const { bars } of sessions) {
      const closed = closedRuns(liquidityRunsFor(bars, 898, 10).setups, 10);
      const stats = evaluateLiquidityRuns(bars, 898, 10);
      expect(stats.reduce((sum, s) => sum + s.n, 0)).toBe(closed.length);
      for (const s of stats) expect(Object.values(s.exits).reduce((a, b) => a + b, 0)).toBe(s.n);
    }
  });

  it("should list at most one road per side in the panel view", () => {
    for (const state of sessions) {
      for (let count = 200; count <= 898; count += 50) {
        const view = liquidityRunView(state, count, 10);
        const dirs = view.items.map((i) => i.road.dir);
        expect(new Set(dirs).size).toBe(dirs.length);
      }
    }
  });

  it("should read FlowRead's thin depth from the road below price", () => {
    for (const state of sessions) {
      for (let count = 200; count <= 898; count += 25) {
        const view = liquidityRunView(state, count, 10);
        expect(view.isDownsideThin).toBe(view.items.find((i) => i.road.dir === -1)?.book?.isThin);
      }
    }
  });

  it("should need a full day of 30m bars and stay off on 1h", () => {
    const thirty = buildSession(0, 30);
    ensureBars(thirty, 300);
    expect(liquidityRunsFor(thirty.bars, 300, 10).hasProfile).toBe(true);
    const hourly = buildSession(0, 60);
    ensureBars(hourly, 300);
    expect(liquidityRunsFor(hourly.bars, 300, 10).hasProfile).toBe(false);
  });
});

/** A canvas context that only records the text and rectangles asked of it. */
function recordingCanvas() {
  const texts: string[] = [];
  const rects: number[][] = [];
  const c = new Proxy({} as Record<string, unknown>, {
    get: (target, key: string) => {
      if (key === "fillText") return (t: string) => texts.push(t);
      if (key === "fillRect") return (...r: number[]) => rects.push(r);
      if (key === "measureText") return (t: string) => ({ width: t.length * 5 });
      return key in target ? target[key] : () => undefined;
    },
  });
  return { c: c as unknown as CanvasRenderingContext2D, texts, rects };
}

describe("liquidity run on the canvas", () => {
  const layout = { x: 0, y: 0, w: 900, h: 500, r: 900, b: 500 };

  it("should draw edge, target and stop for an open setup, inside the plot", () => {
    const [state, setup] = sessions
      .flatMap((s) => liquidityRunsFor(s.bars, 898, 10).setups.map((found) => [s, found] as const))
      .find(([, found]) => found.triggerIdx !== undefined)!;
    const count = setup.triggerIdx! + 1;
    const recording = recordingCanvas();
    const labels: LabelHit[] = [];
    const prices = state.bars.slice(0, count).flatMap((b) => [b.h, b.l]);
    const viewport = { center: count - 40, visible: 100, tCenter: 0, tVisible: 100, minP: Math.min(...prices) - 2, maxP: Math.max(...prices) + 2, tMinP: 0, tMaxP: 0 };
    drawLiquidityRun({ c: recording.c, layout, viewport, bw: 9, labels, theme: THEMES.ion }, { ...state, costBps: 10 }, count);

    expect(recording.texts.some((t) => t.startsWith("LRLR") && t.includes("EDGE"))).toBe(true);
    expect(recording.texts.some((t) => t.startsWith("TARGET"))).toBe(true);
    expect(recording.texts.some((t) => t.startsWith("STOP"))).toBe(true);
    expect(labels.some((l) => l.signal?.kind === "LRLR" && l.signal.dir === setup.dir)).toBe(true);
    for (const [x, y, w, h] of recording.rects) {
      expect(w!).toBeGreaterThan(0);
      expect(h!).toBeGreaterThan(0);
      expect(x!).toBeGreaterThanOrEqual(layout.x);
      expect(y!).toBeGreaterThanOrEqual(layout.y);
    }
  });
});
