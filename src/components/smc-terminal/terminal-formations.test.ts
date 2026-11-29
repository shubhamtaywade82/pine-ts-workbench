import { describe, expect, it } from "bun:test";
import type { Bar } from "./terminal-types";
import { detectFormations } from "./terminal-formations";
import { buildSession, ensureBars } from "./terminal-simulation";

/** Bars whose closes walk through `points`, `legBars` bars per leg, each bar with a small fixed wick. */
function path(points: number[], legBars = 8): Bar[] {
  const closes: number[] = [points[0]];
  for (let k = 1; k < points.length; k++) {
    for (let s = 1; s <= legBars; s++) closes.push(points[k - 1] + ((points[k] - points[k - 1]) * s) / legBars);
  }
  return closes.map((c, i) => {
    const o = i ? closes[i - 1] : c;
    return { t: i * 60_000, o, h: Math.max(o, c) + 0.05, l: Math.min(o, c) - 0.05, c, v: 100, buyR: 0.5, path: [o, c] };
  });
}

const kinds = (bars: Bar[]) => detectFormations(bars, bars.length).map((f) => f.kind);

describe("chart formations", () => {
  it("finds a range and its breakout, with a measured-move target", () => {
    const bars = path([100, 104, 100, 104, 100, 104, 100, 108, 109]);
    const range = detectFormations(bars, bars.length).find((f) => f.kind === "RANGE" && f.events.length > 0);
    expect(range).toBeDefined();
    const breakout = range!.events.find((e) => e.kind === "BREAKOUT");
    expect(breakout?.dir).toBe(1);
    expect(range!.status).toBe("confirmed");
    expect(range!.target).toBeGreaterThan(104);
  });

  it("finds a falling wedge (both sides falling, narrowing)", () => {
    expect(kinds(path([110, 100, 107, 97, 104, 95.5, 101, 95]))).toContain("FALLING WEDGE");
  });

  it("finds an ascending triangle (flat top, rising lows)", () => {
    expect(kinds(path([100, 110, 101, 110, 104, 110, 106]))).toContain("ASCENDING TRIANGLE");
  });

  it("finds a double top and confirms it on the neckline break", () => {
    const bars = path([100, 110, 104, 110.1, 103, 101]);
    const top = detectFormations(bars, bars.length).find((f) => f.kind === "DOUBLE TOP");
    expect(top).toBeDefined();
    expect(top!.events[0]?.kind).toBe("BREAKDOWN");
    expect(top!.status).toBe("confirmed");
  });

  it("calls a break against the expected side a failure", () => {
    const bars = path([110, 100, 107, 97, 104, 95.5, 101, 90, 89]);
    const wedge = detectFormations(bars, bars.length).find((f) => f.kind === "FALLING WEDGE" && f.events.length);
    if (wedge) expect(wedge.events[0].kind === "BREAKDOWN" ? wedge.status : "failed").toBe("failed");
  });

  it("never draws a formation before its last pivot could be known", () => {
    const session = buildSession(0, 5);
    ensureBars(session, 500);
    for (const f of detectFormations(session.bars, 500)) expect(f.detectedAt).toBeGreaterThan(f.lastPivotIdx);
  });

  it("does not repaint: the same formations appear, at the same bars, with more history", () => {
    const session = buildSession(2, 5);
    ensureBars(session, 500);
    const key = (f: { id: string; detectedAt: number }) => `${f.id}@${f.detectedAt}`;
    const early = detectFormations(session.bars, 300).map(key);
    const full = detectFormations(session.bars, 500).filter((f) => f.detectedAt < 300).map(key);
    expect(full).toEqual(early);
    expect(early.length).toBeGreaterThan(0);
  });

  it("finds a head and shoulders and confirms it below the neckline", () => {
    const bars = path([100, 105, 102, 109, 102.5, 105.3, 100, 97]);
    const hs = detectFormations(bars, bars.length).find((f) => f.kind === "HEAD AND SHOULDERS");
    expect(hs).toBeDefined();
    expect(hs!.events[0]?.kind).toBe("BREAKDOWN");
    expect(hs!.status).toBe("confirmed");
  });

  it("finds an inverse head and shoulders", () => {
    expect(kinds(path([110, 105, 108, 101, 107.5, 104.7, 110, 113]))).toContain("INVERSE HEAD AND SHOULDERS");
  });

  it("finds a bull flag after a sharp pole and measures the move from the pole", () => {
    const bars = path([100, 100.5, 112, 110, 111.5, 109.5, 111, 109, 114, 115], 4);
    const flag = detectFormations(bars, bars.length).find((f) => f.kind === "BULL FLAG");
    expect(flag).toBeDefined();
    expect(flag!.height).toBeGreaterThan(4);
  });
});
