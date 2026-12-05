import { describe, expect, it } from "bun:test";
import type { CryptoOptionsPositioning } from "./crypto-options";
import { evaluateFlowRead } from "./flowread-engine";
import type { RawOhlcvBar } from "./flowread-profile";

const DAY_MS = 86_400_000;

function baseBars(): RawOhlcvBar[] {
  const bars: RawOhlcvBar[] = [];
  for (let i = 0; i < 22; i++) {
    const mid = i < 12 ? 105 : 104;
    bars.push({
      t: DAY_MS * 10 + i * 300_000,
      o: mid,
      h: mid + 1.5,
      l: mid - 1.5,
      c: mid + (i % 2 === 0 ? 0.2 : -0.2),
      v: i < 18 ? 1000 : 120,
      buyR: 0.5,
    });
  }
  return bars;
}

const posGammaOptions: CryptoOptionsPositioning = {
  symbol: "SOLUSDT",
  underlying: "SOL",
  optionsAvailable: true,
  methodology: "oi-convention",
  spot: 100,
  regime: "POSITIVE_GAMMA",
  netGexUsd: 2_500_000,
  netDexUsd: 1_200_000,
  netCharmUsdPerDay: 50_000,
  netVannaUsdPerVolPct: 120_000,
  gammaFlip: 97,
  callWall: 108,
  putWall: 99,
  maxNegGexStrike: 92,
  atmIvPct: 72,
  strikes: [
    { strike: 99, callOi: 100, putOi: 4000, gexUsd: 800_000, dexUsd: 100_000, charmUsdPerDay: 10_000, vannaUsdPerVolPct: 20_000 },
    { strike: 108, callOi: 5000, putOi: 100, gexUsd: 1_700_000, dexUsd: 1_100_000, charmUsdPerDay: 40_000, vannaUsdPerVolPct: 100_000 },
  ],
  updatedAt: DAY_MS * 10,
};

const negGammaOptions: CryptoOptionsPositioning = {
  symbol: "SOLUSDT",
  underlying: "SOL",
  optionsAvailable: true,
  methodology: "flow-weighted",
  spot: 95,
  regime: "NEGATIVE_GAMMA",
  netGexUsd: -3_500_000,
  netDexUsd: -2_000_000,
  netCharmUsdPerDay: -180_000,
  netVannaUsdPerVolPct: -400_000,
  gammaFlip: 101,
  callWall: 108,
  putWall: 85,
  maxNegGexStrike: 98,
  atmIvPct: 92,
  dvol: 84,
  dvolTrend: "RISING",
  strikes: [
    { strike: 98, callOi: 3000, putOi: 4500, gexUsd: -2_200_000, dexUsd: -1_500_000, charmUsdPerDay: -120_000, vannaUsdPerVolPct: -250_000 },
    { strike: 102, callOi: 4000, putOi: 1000, gexUsd: -1_300_000, dexUsd: -500_000, charmUsdPerDay: -60_000, vannaUsdPerVolPct: -150_000 },
  ],
  updatedAt: DAY_MS * 10,
};

describe("evaluateFlowRead", () => {
  it("should trigger LONG on Positive Gamma + Bullish Absorption at support/LVN and build a risk-first plan", () => {
    const bars = baseBars();
    // Sharp drop into 99 support + Put Wall with heavy selling absorbed (buyR=0.15, flat close)
    bars.push({
      t: DAY_MS * 10 + 22 * 300_000,
      o: 99.6,
      h: 100.1,
      l: 98.9,
      c: 99.8,
      v: 4200,
      buyR: 0.15,
    });

    const snap = evaluateFlowRead({
      bars,
      price: 99.8,
      funding: 0.0001,
      oiQuadrant: "SHORT COVERING",
      options: posGammaOptions,
    });

    expect(snap.mode).toBe("OPTIONS_ENHANCED");
    expect(snap.context.gammaRegime).toBe("POSITIVE_GAMMA");
    expect(snap.confirmation.signal).toBe("LONG_TRIGGER");
    expect(snap.confirmation.pattern).toBe("ABSORPTION");
    expect(snap.plan).toBeDefined();
    expect(snap.plan!.side).toBe("long");
    expect(snap.plan!.stop).toBeLessThan(snap.plan!.entry);
    expect(snap.plan!.target).toBeGreaterThan(snap.plan!.entry);
  });

  it("should WAIT in Positive Gamma when there is no absorption or CVD divergence", () => {
    const bars = baseBars();
    const snap = evaluateFlowRead({
      bars,
      price: 104,
      options: posGammaOptions,
    });

    expect(snap.context.gammaRegime).toBe("POSITIVE_GAMMA");
    expect(snap.confirmation.signal).toBe("WAIT");
  });

  it("should score 6-Factor Crash Risk >= 5 and trigger SHORT on Negative Gamma breakdown", () => {
    const bars = baseBars();
    // Breakdown bar below VAL with strong negative delta and volume
    bars.push({
      t: DAY_MS * 10 + 22 * 300_000,
      o: 99.0,
      h: 99.2,
      l: 94.5,
      c: 95.0,
      v: 4500,
      buyR: 0.12,
    });

    const snap = evaluateFlowRead({
      bars,
      price: 95.0,
      funding: 0.0008,
      oiQuadrant: "SHORTS OPENING",
      oiChangePct: -6.5,
      thinBookDepth: true,
      options: negGammaOptions,
      activeSide: "long",
    });

    expect(snap.context.gammaRegime).toBe("NEGATIVE_GAMMA");
    expect(snap.crashRisk.score).toBeGreaterThanOrEqual(5);
    expect(snap.crashRisk.level).toBe("EXTREME");
    expect(snap.crashRisk.cryptoAccelerators.length).toBeGreaterThanOrEqual(2);
    expect(snap.confirmation.signal).toBe("SHORT_TRIGGER");
    expect(snap.monitor?.action).toBe("EXIT");
  });

  it("should fall back cleanly to FUTURES_ONLY mode when options data is unavailable", () => {
    const bars = baseBars();
    bars.push({
      t: DAY_MS * 10 + 22 * 300_000,
      o: 100.0,
      h: 100.4,
      l: 99.2,
      c: 100.2,
      v: 4000,
      buyR: 0.15,
    });

    const snap = evaluateFlowRead({ bars, price: 100.2 });
    expect(snap.mode).toBe("FUTURES_ONLY");
    expect(snap.context.gammaRegime).toBe("UNAVAILABLE");
    expect(snap.confirmation.signal).toBe("LONG_TRIGGER");
  });
});
