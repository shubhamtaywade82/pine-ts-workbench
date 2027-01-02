/**
 * Low-resistance liquidity run (LRLR): price leaves a high-volume band into a thin stretch of the rolling volume
 * profile (the "road"), pulls back to the band's edge, holds, and targets the next high-volume band.
 *
 * A deterministic state machine over closed bars: BREAK -> RETEST -> OPEN -> DONE. Every decision at bar `i` reads
 * bars up to `i` only, and the profile a break is judged against stops at bar `i - 1`, so nothing repaints.
 *
 * The profile spreads each candle's volume evenly across its range. That approximates volume at price: enough to
 * screen for setups, not to prove an edge.
 */

import { computeVolumeProfile, heavyBands, thinBinShare, type FlowBar, type PriceBand, type VolumeProfileResult } from "./flowread-profile";

export interface LiquidityRunRules {
  /** Rolling volume-profile window. */
  readonly windowMs: number;
  /** The profile is not trusted until its bars span at least this long and number at least `minProfileBars`. */
  readonly minCoverageMs: number;
  readonly minProfileBars: number;
  readonly profileBins: number;
  readonly atrBars: number;
  /** A road narrower than this many ATRs is ignored. */
  readonly minRoadAtr: number;
  /** Share of the road's profile bins that must be low-volume. */
  readonly minThinShare: number;
  /** A break is a close this many ATRs beyond the band's edge. */
  readonly breakAtr: number;
  /** A pullback counts as a retest when it comes within this many ATRs of the edge. */
  readonly retestAtr: number;
  readonly maxRetestBars: number;
  /** Price running this far along the road before any pullback means the entry is gone. */
  readonly maxChaseShare: number;
  /** Bars, counting the retest bar, in which the hold must print. */
  readonly maxHoldBars: number;
  readonly stopBufferAtr: number;
  /** The target sits this many ATRs before the next high-volume band. */
  readonly targetFrontRunAtr: number;
  /** Minimum reward-to-risk after round-trip costs, judged at the entry price. */
  readonly minNetRr: number;
  /** An open trade is closed at the market after this many bars. */
  readonly maxTradeBars: number;
}

const HOUR_MS = 3_600_000;

export const DEFAULT_LIQUIDITY_RUN_RULES: LiquidityRunRules = {
  windowMs: 24 * HOUR_MS,
  minCoverageMs: 12 * HOUR_MS,
  minProfileBars: 48,
  profileBins: 48,
  atrBars: 14,
  minRoadAtr: 1,
  minThinShare: 0.5,
  breakAtr: 0.1,
  retestAtr: 0.25,
  maxRetestBars: 12,
  maxChaseShare: 0.5,
  maxHoldBars: 3,
  stopBufferAtr: 0.25,
  targetFrontRunAtr: 0.1,
  minNetRr: 1.5,
  maxTradeBars: 48,
};

export type RunDir = 1 | -1;

/** An open road: leaving `band` through `edge` in direction `dir`, with nothing heavy until `jam`. */
export interface Road {
  readonly dir: RunDir;
  /** The high-volume band price is leaving. */
  readonly band: PriceBand;
  readonly edge: number;
  /** Near edge of the next high-volume band. */
  readonly jam: number;
  readonly thinShare: number;
}

export type RunPhase = "BREAK" | "RETEST" | "OPEN" | "DONE";
export type TradeExit = "TARGET" | "STOP" | "BACK_INSIDE" | "TIME";
/** Why a setup ended without a trade. */
export type NoTrade = "FAILED_RETEST" | "NO_RETEST" | "RAN_AWAY" | "NO_HOLD" | "LOW_NET_RR";

export interface LiquiditySetup {
  readonly dir: RunDir;
  readonly road: Road;
  /** ATR at the break; every tolerance of this setup is measured in it. */
  readonly atr: number;
  readonly target: number;
  readonly breakIdx: number;
  readonly phase: RunPhase;
  readonly retestIdx?: number;
  /** Furthest the pullback went against the break. */
  readonly pullback?: number;
  readonly triggerIdx?: number;
  readonly entry?: number;
  readonly stop?: number;
  /** Reward-to-risk after costs at entry. */
  readonly netRr?: number;
  readonly endIdx?: number;
  readonly end?: TradeExit | NoTrade;
  readonly exit?: number;
}

export interface LiquidityRunResult {
  /** Every break seen, oldest first; at most one per direction is not DONE. */
  readonly setups: readonly LiquiditySetup[];
  /** Roads open from the band the last closed price sits in. Nothing has broken yet. */
  readonly watching: readonly Road[];
  readonly atr: number;
  /** How much history the latest profile covers, capped at the window. */
  readonly coverageMs: number;
  /** False when the loaded bars are too short or too coarse for the profile. */
  readonly hasProfile: boolean;
}

export interface LiquidityRunOptions {
  /** Round-trip trading cost in basis points. */
  readonly costBps: number;
  readonly rules?: LiquidityRunRules;
}

const BPS = 10_000;

/** Net return of a trade in basis points of the entry price, after round-trip costs. */
export const runNetBps = (dir: RunDir, entry: number, exit: number, costBps: number): number =>
  ((dir * (exit - entry)) / entry) * BPS - costBps;

/** Reward over risk once costs shrink the win and widen the loss. Zero or less when the trade cannot pay. */
export function netRewardRisk(dir: RunDir, entry: number, stop: number, target: number, costBps: number): number {
  const loss = -runNetBps(dir, entry, stop, costBps);
  return loss > 0 ? runNetBps(dir, entry, target, costBps) / loss : 0;
}

/** Every road in a profile that is wide and thin enough to trade. */
export function findRoads(profile: VolumeProfileResult, atr: number, rules: LiquidityRunRules = DEFAULT_LIQUIDITY_RUN_RULES): Road[] {
  const bands = heavyBands(profile);
  const roads: Road[] = [];
  for (let i = 1; i < bands.length; i++) {
    const below = bands[i - 1]!;
    const above = bands[i]!;
    const gap = { low: below.high, high: above.low };
    if (!(atr > 0) || gap.high - gap.low < atr * rules.minRoadAtr) continue;
    const thinShare = thinBinShare(profile, gap);
    if (thinShare < rules.minThinShare) continue;
    roads.push({ dir: 1, band: below, edge: gap.low, jam: gap.high, thinShare });
    roads.push({ dir: -1, band: above, edge: gap.high, jam: gap.low, thinShare });
  }
  return roads;
}

/** Average bar range over the `n` bars before `end`. */
function atrBefore(bars: readonly FlowBar[], end: number, n: number): number {
  const from = Math.max(0, end - n);
  let total = 0;
  for (let i = from; i < end; i++) total += bars[i]!.h - bars[i]!.l;
  return end > from ? total / (end - from) : 0;
}

interface ProfileAt {
  readonly profile: VolumeProfileResult;
  readonly coverageMs: number;
}

/** The rolling profile of the bars before `end`, as seen at time `now`. */
function profileBefore(bars: readonly FlowBar[], end: number, now: number, rules: LiquidityRunRules): ProfileAt | undefined {
  let from = end;
  while (from > 0 && bars[from - 1]!.t >= now - rules.windowMs) from--;
  if (end - from < rules.minProfileBars) return undefined;
  const coverageMs = now - bars[from]!.t;
  if (coverageMs < rules.minCoverageMs) return undefined;
  const profile = computeVolumeProfile(bars.slice(from, end), rules.profileBins);
  return profile && { profile, coverageMs };
}

const done = (setup: LiquiditySetup, endIdx: number, end: TradeExit | NoTrade, exit?: number): LiquiditySetup =>
  ({ ...setup, phase: "DONE", endIdx, end, exit });

/** Manages an open trade on one later bar. A bar touching stop and target counts as the stop: its path is unknown. */
function manageOpen(setup: LiquiditySetup, bar: FlowBar, i: number, rules: LiquidityRunRules): LiquiditySetup {
  const { dir, target, road } = setup;
  const stop = setup.stop!;
  const worst = dir === 1 ? bar.l : bar.h;
  const best = dir === 1 ? bar.h : bar.l;
  // A bar that opens past the stop fills at the open, not at the stop.
  if (dir * (bar.o - stop) <= 0) return done(setup, i, "STOP", bar.o);
  if (dir * (worst - stop) <= 0) return done(setup, i, "STOP", stop);
  if (dir * (best - target) >= 0) return done(setup, i, "TARGET", target);
  if (dir * (bar.c - road.edge) <= 0) return done(setup, i, "BACK_INSIDE", bar.c);
  if (i - setup.triggerIdx! >= rules.maxTradeBars) return done(setup, i, "TIME", bar.c);
  return setup;
}

/** Moves a broken-out setup that has no trade yet through retest and hold. */
function advancePending(setup: LiquiditySetup, bar: FlowBar, i: number, costBps: number, rules: LiquidityRunRules): LiquiditySetup {
  const { dir, road, atr, target } = setup;
  const edge = road.edge;
  const against = dir === 1 ? bar.l : bar.h;
  const along = dir === 1 ? bar.h : bar.l;
  if (dir * (bar.c - edge) <= 0) return done(setup, i, "FAILED_RETEST");
  if (dir * (along - target) >= 0) return done(setup, i, "RAN_AWAY");

  let next = setup;
  if (setup.phase === "BREAK") {
    if (dir * (against - (edge + dir * rules.retestAtr * atr)) > 0) {
      if (dir * (along - edge) >= rules.maxChaseShare * Math.abs(target - edge)) return done(setup, i, "RAN_AWAY");
      return i - setup.breakIdx >= rules.maxRetestBars ? done(setup, i, "NO_RETEST") : setup;
    }
    next = { ...setup, phase: "RETEST", retestIdx: i, pullback: against };
  } else {
    next = { ...setup, pullback: dir === 1 ? Math.min(setup.pullback!, against) : Math.max(setup.pullback!, against) };
  }

  // Hold: already beyond the edge (checked above), and closing in the half of the bar that favours the break.
  const isRejection = dir * (bar.c - (bar.h + bar.l) / 2) >= 0;
  if (!isRejection) return i - next.retestIdx! >= rules.maxHoldBars - 1 ? done(next, i, "NO_HOLD") : next;

  const entry = bar.c;
  const anchor = dir === 1 ? Math.min(next.pullback!, edge) : Math.max(next.pullback!, edge);
  const stop = anchor - dir * rules.stopBufferAtr * atr;
  const netRr = netRewardRisk(dir, entry, stop, target, costBps);
  const triggered: LiquiditySetup = { ...next, entry, stop, netRr };
  if (netRr < rules.minNetRr) return done(triggered, i, "LOW_NET_RR");
  return { ...triggered, phase: "OPEN", triggerIdx: i };
}

function breakAt(
  roads: readonly Road[], dir: RunDir, prev: FlowBar, bar: FlowBar, i: number, atr: number, rules: LiquidityRunRules,
): LiquiditySetup | undefined {
  const buffer = rules.breakAtr * atr;
  for (const road of roads) {
    if (road.dir !== dir) continue;
    const wasInside = prev.c >= road.band.low - (dir === -1 ? buffer : 0) && prev.c <= road.band.high + (dir === 1 ? buffer : 0);
    const target = road.jam - dir * rules.targetFrontRunAtr * atr;
    const along = dir === 1 ? bar.h : bar.l;
    if (!wasInside || dir * (bar.c - road.edge) <= buffer || dir * (along - target) >= 0) continue;
    return { dir, road, atr, target, breakIdx: i, phase: "BREAK" };
  }
  return undefined;
}

const DIRECTIONS: readonly RunDir[] = [1, -1];

/** Runs the state machine over the first `count` closed bars. */
export function detectLiquidityRuns(bars: readonly FlowBar[], count: number, options: LiquidityRunOptions): LiquidityRunResult {
  const rules = options.rules ?? DEFAULT_LIQUIDITY_RUN_RULES;
  const n = Math.max(0, Math.min(count, bars.length));
  const setups: LiquiditySetup[] = [];
  const active = new Map<RunDir, number>();

  for (let i = 1; i < n; i++) {
    const bar = bars[i]!;
    const free = DIRECTIONS.filter((dir) => !active.has(dir));
    for (const [dir, at] of [...active]) {
      const current = setups[at]!;
      const next = current.phase === "OPEN" ? manageOpen(current, bar, i, rules) : advancePending(current, bar, i, options.costBps, rules);
      setups[at] = next;
      if (next.phase === "DONE") active.delete(dir);
    }
    if (free.length === 0) continue;
    const at = profileBefore(bars, i, bar.t, rules);
    if (!at) continue;
    const atr = atrBefore(bars, i, rules.atrBars);
    const roads = findRoads(at.profile, atr, rules);
    for (const dir of free) {
      const setup = breakAt(roads, dir, bars[i - 1]!, bar, i, atr, rules);
      if (!setup) continue;
      active.set(dir, setups.length);
      setups.push(setup);
    }
  }

  const last = bars[n - 1];
  const latest = last ? profileBefore(bars, n, last.t, rules) : undefined;
  const atr = atrBefore(bars, n, rules.atrBars);
  const watching = latest && last
    ? findRoads(latest.profile, atr, rules).filter((r) => !active.has(r.dir) && last.c >= r.band.low && last.c <= r.band.high)
    : [];
  return { setups, watching, atr, coverageMs: latest?.coverageMs ?? 0, hasProfile: latest !== undefined };
}

/** Resting size on the live book inside a road, against resting size inside the heavy band behind it. */
export interface RoadBook {
  /** Road size per tick over band size per tick; below 1 means fewer resting orders on the road. */
  readonly ratio: number;
  readonly isThin: boolean;
}

/** A road is thin on the book when its size per tick is at most this share of the heavy band's. */
export const THIN_BOOK_RATIO = 0.5;
/** Less of the road than this inside the book's window says nothing about the road. */
const MIN_BOOK_COVERAGE = 0.25;

interface Density {
  readonly perTick: number;
  readonly covered: number;
}

function bookDensity(book: ReadonlyMap<number, number>, tick: number, band: PriceBand, window: PriceBand): Density | undefined {
  const low = Math.max(band.low, window.low);
  const high = Math.min(band.high, window.high);
  const from = Math.ceil(low / tick - 1e-6);
  const to = Math.floor(high / tick + 1e-6);
  if (to < from) return undefined;
  let size = 0;
  for (const [idx, qty] of book) if (idx >= from && idx <= to) size += qty;
  return { perTick: size / (to - from + 1), covered: (high - low) / (band.high - band.low) };
}

/**
 * Thin-liquidity check on the live book (`price / tick` -> size). Undefined when the book's window does not reach
 * far enough into the road or the band to compare them.
 */
export function roadBook(book: ReadonlyMap<number, number>, tick: number, road: Road): RoadBook | undefined {
  if (book.size === 0 || !(tick > 0)) return undefined;
  let min = Infinity;
  let max = -Infinity;
  for (const idx of book.keys()) {
    if (idx < min) min = idx;
    if (idx > max) max = idx;
  }
  const window = { low: min * tick, high: max * tick };
  const span = { low: Math.min(road.edge, road.jam), high: Math.max(road.edge, road.jam) };
  const onRoad = bookDensity(book, tick, span, window);
  const behind = bookDensity(book, tick, road.band, window);
  if (!onRoad || !behind || onRoad.covered < MIN_BOOK_COVERAGE || behind.perTick <= 0) return undefined;
  const ratio = onRoad.perTick / behind.perTick;
  return { ratio, isThin: ratio <= THIN_BOOK_RATIO };
}
