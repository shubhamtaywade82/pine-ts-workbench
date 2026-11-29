import { describe, expect, test } from "bun:test";
import { toMicroState } from "@/lib/decision-intelligence/snapshot";
import { buildTev1Snapshot, candidateOf } from "./terminal-tev1";
import { buildSession, ensureBars } from "./terminal-simulation";
import { computeMarketContext } from "./terminal-market-context";

function session() {
  const state = buildSession(0, 5);
  ensureBars(state, 230);
  state.playhead = 229.5;
  return state;
}

describe("tev1 snapshot", () => {
  test("carries the terminal's own trend, score and walls, with clean prices", () => {
    const state = session();
    const context = computeMarketContext(state.bars, 229);
    const snap = buildTev1Snapshot({ symbol: "SOLUSDT", state, count: 229, context, isLive: true });
    expect(snap.marketRegime.summaryScore).toBe(Number(context!.score.toFixed(2)));
    const micro = toMicroState(snap);
    expect(micro).not.toMatch(/\d\.\d{11,}/);
    expect(micro).toContain("SYM:SOLUSDT|TF:5m");
  });

  test("marks missing technicals when there is no context, and a stale feed when not live", () => {
    const state = session();
    const snap = buildTev1Snapshot({ symbol: "SOLUSDT", state, count: 229, isLive: false });
    expect(snap.dataQuality.missingFields).toContain("technicals");
    expect(snap.orderFlow.feedStatus).toBe("STALE");
  });

  test("turns a plan into a candidate with its reward-to-risk", () => {
    expect(candidateOf({ side: "short", entry: 100, stop: 102, target: 94 })).toEqual({ side: "SHORT", entry: 100, stopLoss: 102, takeProfit: 94, riskReward: 3 });
  });
});
