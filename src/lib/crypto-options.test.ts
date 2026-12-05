import { describe, expect, it } from "bun:test";
import {
  computeBlackScholesGreeks,
  computeCryptoOptionsPositioning,
  unavailableOptionsPositioning,
  type OptionContractInput,
} from "./crypto-options";

const NOW = 1_796_000_000_000;
const EXP_7D = NOW + 7 * 86_400_000;

describe("computeBlackScholesGreeks", () => {
  it("should compute analytical Delta, Gamma, Charm, and Vanna with valid signs", () => {
    const atmCall = computeBlackScholesGreeks(100, 100, 7 / 365, 0.8, "call");
    const otmCall = computeBlackScholesGreeks(100, 115, 7 / 365, 0.8, "call");
    const otmPut = computeBlackScholesGreeks(100, 85, 7 / 365, 0.8, "put");

    expect(atmCall.delta).toBeGreaterThan(0.45);
    expect(atmCall.delta).toBeLessThan(0.6);
    expect(atmCall.gamma).toBeGreaterThan(0);
    // OTM call loses delta as time passes (negative charm), ITM/OTM signs behave smoothly
    expect(otmCall.charmPerDay).toBeLessThan(0);
    expect(otmPut.charmPerDay).toBeGreaterThan(0);
    // OTM call has positive vanna (higher IV pushes OTM delta toward 0.5)
    expect(otmCall.vannaPerVolPct).toBeGreaterThan(0);
    // OTM put has negative vanna (higher IV pushes OTM put delta from -0.2 toward -0.5)
    expect(otmPut.vannaPerVolPct).toBeLessThan(0);
  });
});

describe("computeCryptoOptionsPositioning", () => {
  it("should identify Positive/Negative Gamma regime, Gamma Flip, Call Wall, and Put Wall", () => {
    const contracts: OptionContractInput[] = [
      { symbol: "SOL-80-P", side: "put", strike: 80, expiryMs: EXP_7D, openInterest: 5000, iv: 0.9 },
      { symbol: "SOL-90-P", side: "put", strike: 90, expiryMs: EXP_7D, openInterest: 4000, iv: 0.85 },
      { symbol: "SOL-100-C", side: "call", strike: 100, expiryMs: EXP_7D, openInterest: 3000, iv: 0.8 },
      { symbol: "SOL-110-C", side: "call", strike: 110, expiryMs: EXP_7D, openInterest: 8000, iv: 0.82 },
    ];

    const pos = computeCryptoOptionsPositioning({
      symbol: "SOLUSDT",
      underlying: "SOL",
      spot: 102,
      contracts,
      dvol: 78,
      dvolTrend: "FLAT",
      now: NOW,
    });

    expect(pos.optionsAvailable).toBe(true);
    expect(pos.methodology).toBe("oi-convention");
    expect(pos.callWall).toBe(110);
    expect(pos.putWall).toBe(80);
    expect(pos.gammaFlip).toBeDefined();
    expect(pos.gammaFlip!).toBeGreaterThanOrEqual(90);
    expect(pos.gammaFlip!).toBeLessThanOrEqual(100);
    expect(pos.dvol).toBe(78);
  });

  it("should switch to flow-weighted methodology when signed taker flow flips dealer GEX negative", () => {
    const contracts: OptionContractInput[] = [
      // Heavy call buying by takers (netTakerFlow > 0) implies dealers are short calls => negative GEX
      { symbol: "BTC-50000-C", side: "call", strike: 50000, expiryMs: EXP_7D, openInterest: 2000, iv: 0.7, netTakerFlow: 500 },
      { symbol: "BTC-45000-C", side: "call", strike: 45000, expiryMs: EXP_7D, openInterest: 3000, iv: 0.7, netTakerFlow: 800 },
    ];

    const pos = computeCryptoOptionsPositioning({
      symbol: "BTCUSDT",
      underlying: "BTC",
      spot: 46000,
      contracts,
      now: NOW,
    });

    expect(pos.methodology).toBe("flow-weighted");
    expect(pos.netGexUsd).toBeLessThan(0);
    expect(pos.regime).toBe("NEGATIVE_GAMMA");
    expect(pos.maxNegGexStrike).toBe(45000);
  });

  it("should return UNAVAILABLE cleanly when no contracts exist", () => {
    const none = unavailableOptionsPositioning("PEPEUSDT", 0.00001, NOW);
    expect(none.optionsAvailable).toBe(false);
    expect(none.regime).toBe("UNAVAILABLE");
  });
});
