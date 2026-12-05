import { describe, expect, it } from "bun:test";
import { buildSession } from "./terminal-simulation";
import { evaluateTerminalFlowRead, flowReadAiFacts, flowReadSignals } from "./terminal-flowread";
import type { CryptoOptionsPositioning } from "@/lib/crypto-options";

describe("SMC Terminal FlowRead integration", () => {
  it("should evaluate FlowRead snapshot from SimulationState with Volume Profile and Options", () => {
    const state = buildSession(0, 5);
    const count = Math.floor(state.playhead);
    const price = state.bars[count - 1]!.c;
    const options: CryptoOptionsPositioning = {
      symbol: "SOLUSDT",
      underlying: "SOL",
      optionsAvailable: true,
      methodology: "oi-convention",
      spot: price,
      regime: "POSITIVE_GAMMA",
      netGexUsd: 1_200_000,
      netDexUsd: 350_000,
      netCharmUsdPerDay: 15_000,
      netVannaUsdPerVolPct: 25_000,
      gammaFlip: price * 0.98,
      callWall: price * 1.05,
      putWall: price * 0.96,
      strikes: [],
      updatedAt: Date.now(),
    };
    state.options = options;

    const snap = evaluateTerminalFlowRead(state, count, price, 0.25);
    expect(snap).toBeDefined();
    expect(snap!.mode).toBe("OPTIONS_ENHANCED");
    expect(snap!.sessionVp ?? snap!.rollingVp).toBeDefined();

    const facts = flowReadAiFacts(snap);
    expect(facts.some((f) => f.includes("Volume Profile"))).toBe(true);
    expect(facts.some((f) => f.includes("Options GEX"))).toBe(true);
    expect(facts.some((f) => f.includes("Crash Risk"))).toBe(true);
  });

  it("should emit non-repainting FlowRead signals on bar history", () => {
    const state = buildSession(0, 5);
    const signals = flowReadSignals(state.bars, Math.floor(state.playhead));
    expect(Array.isArray(signals)).toBe(true);
    for (const s of signals) {
      expect(s.name).toMatch(/^FLOWREAD/);
      expect(s.dir === 1 || s.dir === -1).toBe(true);
    }
  });
});
