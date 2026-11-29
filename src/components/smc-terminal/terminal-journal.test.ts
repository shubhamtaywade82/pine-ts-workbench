import { describe, expect, it } from "bun:test";
import type { Bar } from "./terminal-types";
import { detectTriggers, EMPTY_TRIGGER_STATE } from "./terminal-triggers";
import {
  JOURNAL_KEY, addEvents, eventId, loadJournal, resolveOutcomes, saveJournal, standingOf, trackRecord, type JournalEvent,
} from "./terminal-journal";
import { summariseReturns } from "./terminal-signal-stats";

const bar = (i: number, close: number): Bar => ({ t: i * 300_000, o: close, h: close + 0.2, l: close - 0.2, c: close, v: 100, buyR: 0.5, path: [close, close] });
const rising = (n: number): Bar[] => Array.from({ length: n }, (_, i) => bar(i, 100 + i));

function event(i: number, dir: 1 | -1 = 1, kind = "BOS"): JournalEvent {
  return { id: eventId("SOLUSDT", 5, { kind: kind as never, dir, t: i * 300_000, price: 100 + i }), symbol: "SOLUSDT", tf: 5, kind: kind as never, dir, t: i * 300_000, price: 100 + i, atr: 1, outcomes: {} };
}

const memory = () => {
  const store = new Map<string, string>();
  return { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
};

describe("trigger detection", () => {
  it("fires a bias flip once and not again on the same bar", () => {
    const bars = rising(80);
    const first = detectTriggers({ ...EMPTY_TRIGGER_STATE, lastBias: "RANGE", lastAlignment: "none" }, { bars, count: 80, bias: "BULLISH", alignment: "none" });
    expect(first.triggers.some((t) => t.kind === "BIAS FLIP" && t.dir === 1)).toBe(true);
    const again = detectTriggers(first.state, { bars, count: 80, bias: "BEARISH", alignment: "none" });
    expect(again.triggers).toEqual([]);
  });

  it("does not fire a bias flip on the first reading, only on a change", () => {
    const bars = rising(80);
    const result = detectTriggers(EMPTY_TRIGGER_STATE, { bars, count: 80, bias: "BULLISH", alignment: "up" });
    expect(result.triggers.some((t) => t.kind === "BIAS FLIP" || t.kind === "HTF ALIGN")).toBe(false);
  });

  it("holds a repeating trigger back for the cooldown", () => {
    const bars = rising(90);
    const a = detectTriggers({ ...EMPTY_TRIGGER_STATE, lastBias: "RANGE" }, { bars, count: 80, bias: "BULLISH", alignment: "none" });
    const b = detectTriggers({ ...a.state, lastBias: "RANGE" }, { bars, count: 82, bias: "BULLISH", alignment: "none" });
    expect(b.triggers.some((t) => t.kind === "BIAS FLIP")).toBe(false);
  });
});

describe("journal", () => {
  it("resolves an outcome only once its horizon has closed, and never twice", () => {
    const bars = rising(40);
    const early = resolveOutcomes([event(10)], bars, 14);
    expect(early[0].outcomes[6]).toBeUndefined();
    const later = resolveOutcomes(early, bars, 20);
    expect(later[0].outcomes[6]).toBeGreaterThan(0);
    expect(later[0].outcomes[12]).toBeUndefined();
    expect(resolveOutcomes(later, bars, 30)[0].outcomes[6]).toBe(later[0].outcomes[6]);
  });

  it("signs the outcome by direction", () => {
    const bars = rising(40);
    const [long, short] = resolveOutcomes([event(10, 1), event(10, -1, "SWEEP")], bars, 30);
    expect(long.outcomes[6]!).toBeGreaterThan(0);
    expect(short.outcomes[6]!).toBeLessThan(0);
  });

  it("survives storage round trips, junk and duplicates", () => {
    const storage = memory();
    saveJournal(storage, addEvents([event(1)], [event(1), event(2)]));
    expect(loadJournal(storage).map((e) => e.t)).toEqual([300_000, 600_000]);
    storage.setItem(JOURNAL_KEY, "{not json");
    expect(loadJournal(storage)).toEqual([]);
  });

  it("keeps a trigger learning until it has enough outcomes, then mutes a loser", () => {
    expect(standingOf(summariseReturns("BOS", 1, [5, -5, 8], [1, -1, 2, -2]))).toBe("learning");
    const losing = Array.from({ length: 40 }, (_, i) => (i % 4 === 0 ? 10 : -30));
    expect(standingOf(summariseReturns("BOS", 1, losing, Array.from({ length: 200 }, (_, i) => (i % 2 ? 5 : -5))))).toBe("quiet");
  });

  it("counts only the matching trigger, side, symbol and timeframe", () => {
    const bars = rising(60);
    const resolved = resolveOutcomes([event(10), event(20), event(25, -1), { ...event(30), symbol: "BTCUSDT" }], bars, 60);
    const record = trackRecord(resolved, "BOS", 1, { symbol: "SOLUSDT", tf: 5 }, bars, 60);
    expect(record.stat.n).toBe(2);
  });
});
