/**
 * Shared Volume Profile (POC, VAH, VAL, HVN, LVN) and Order Flow (CVD, absorption, exhaustion)
 * engine for both Charts Workbench and SMC Terminal.
 */

export interface FlowBar {
  readonly t: number;
  readonly o: number;
  readonly h: number;
  readonly l: number;
  readonly c: number;
  readonly v: number;
  readonly buyR: number;
}

export interface RawOhlcvBar {
  readonly time?: number;
  readonly open?: number;
  readonly high?: number;
  readonly low?: number;
  readonly close?: number;
  readonly volume?: number;
  readonly takerBuyVolume?: number;
  readonly t?: number;
  readonly o?: number;
  readonly h?: number;
  readonly l?: number;
  readonly c?: number;
  readonly v?: number;
  readonly buyR?: number;
}

export interface VolumeProfileBin {
  readonly price: number;
  readonly low: number;
  readonly high: number;
  readonly volume: number;
  readonly buyVolume: number;
  readonly sellVolume: number;
}

export interface VolumeProfileResult {
  readonly bins: readonly VolumeProfileBin[];
  readonly totalVolume: number;
  readonly poc: number;
  readonly vah: number;
  readonly val: number;
  readonly hvns: readonly number[];
  readonly lvns: readonly number[];
}

export interface OrderFlowMark {
  readonly kind: "absorb" | "exhaust";
  readonly dir: "bull" | "bear";
  readonly fromIdx: number;
  readonly idx: number;
  readonly price: number;
  readonly volumeRatio: number;
}

export interface OrderFlowDivergence {
  readonly dir: "bull" | "bear";
  readonly fromIdx: number;
  readonly toIdx: number;
}

export interface OrderFlowSeries {
  readonly deltas: readonly number[];
  readonly cvd: readonly number[];
  readonly marks: readonly OrderFlowMark[];
  readonly divergences: readonly OrderFlowDivergence[];
  readonly lastCvdSlope: number;
}

const DAY_MS = 86_400_000;
const VALUE_AREA_SHARE = 0.7;
const HVN_MULT = 1.3;
const LVN_MULT = 0.65;
const BASELINE_BARS = 20;
const ABSORB_VOL_MULT = 2;
const ABSORB_MIN_IMBALANCE = 0.15;
const ABSORB_MAX_PROGRESS = 0.35;
const EXHAUST_VOL_MULT = 0.7;
const EXHAUST_MAX_IMBALANCE = 0.15;
const EXHAUST_FADE_BARS = 3;
const EXHAUST_TREND_BARS = 6;
const EXHAUST_MIN_MOVE_RANGES = 2;
const SWING_LEN = 3;
const DIVERGENCE_MAX_SPAN = 60;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function inferBuyRatio(bar: RawOhlcvBar, o: number, h: number, l: number, c: number, v: number): number {
  if (typeof bar.buyR === "number" && Number.isFinite(bar.buyR)) return clamp(bar.buyR, 0, 1);
  if (typeof bar.takerBuyVolume === "number" && Number.isFinite(bar.takerBuyVolume) && v > 0) {
    return clamp(bar.takerBuyVolume / v, 0, 1);
  }
  const range = h - l;
  if (range <= 0) return c >= o ? 0.6 : 0.4;
  return clamp(0.5 + ((c - o) / range) * 0.35, 0.1, 0.9);
}

/** Normalizes both Charts FeedBar and SMC Terminal Bar into a uniform FlowBar array. */
export function normalizeFlowBars(bars: readonly RawOhlcvBar[]): FlowBar[] {
  const out: FlowBar[] = [];
  for (const bar of bars) {
    const t = bar.t ?? bar.time ?? 0;
    const o = bar.o ?? bar.open ?? 0;
    const h = bar.h ?? bar.high ?? o;
    const l = bar.l ?? bar.low ?? o;
    const c = bar.c ?? bar.close ?? o;
    const v = Math.max(0, bar.v ?? bar.volume ?? 0);
    if (!Number.isFinite(o) || !Number.isFinite(c) || c <= 0) continue;
    out.push({ t, o, h, l, c, v, buyR: inferBuyRatio(bar, o, h, l, c, v) });
  }
  return out;
}

function accumulateBins(bars: readonly FlowBar[], minP: number, step: number, count: number): VolumeProfileBin[] {
  const vols = new Array<number>(count).fill(0);
  const buys = new Array<number>(count).fill(0);
  const sells = new Array<number>(count).fill(0);
  for (const bar of bars) {
    if (bar.v <= 0) continue;
    const i0 = clamp(Math.floor((bar.l - minP) / step), 0, count - 1);
    const i1 = clamp(Math.floor((bar.h - minP) / step), 0, count - 1);
    const share = bar.v / (i1 - i0 + 1);
    for (let i = i0; i <= i1; i++) {
      vols[i] += share;
      buys[i] += share * bar.buyR;
      sells[i] += share * (1 - bar.buyR);
    }
  }
  return vols.map((volume, i) => {
    const low = minP + i * step;
    const high = low + step;
    return { price: low + step / 2, low, high, volume, buyVolume: buys[i]!, sellVolume: sells[i]! };
  });
}

function valueAreaIndices(bins: readonly VolumeProfileBin[], pocIdx: number, totalVol: number): [number, number] {
  let lo = pocIdx;
  let hi = pocIdx;
  let covered = bins[pocIdx]?.volume ?? 0;
  const target = totalVol * VALUE_AREA_SHARE;
  while (covered < target && (lo > 0 || hi < bins.length - 1)) {
    const leftVol = lo > 0 ? bins[lo - 1]!.volume : -1;
    const rightVol = hi < bins.length - 1 ? bins[hi + 1]!.volume : -1;
    if (rightVol >= leftVol && hi < bins.length - 1) {
      hi += 1;
      covered += bins[hi]!.volume;
    } else if (lo > 0) {
      lo -= 1;
      covered += bins[lo]!.volume;
    } else {
      break;
    }
  }
  return [lo, hi];
}

function extractNodes(bins: readonly VolumeProfileBin[], meanVol: number): { hvns: number[]; lvns: number[] } {
  const hvns: number[] = [];
  const lvns: number[] = [];
  for (let i = 1; i < bins.length - 1; i++) {
    const prev = bins[i - 1]!.volume;
    const cur = bins[i]!.volume;
    const next = bins[i + 1]!.volume;
    if (cur >= meanVol * HVN_MULT && cur >= prev && cur >= next) hvns.push(bins[i]!.price);
    // Only valleys inside populated ranges count as LVNs so empty boundary edges are not flagged.
    if (cur <= meanVol * LVN_MULT && cur <= prev && cur <= next && (prev > 0 || next > 0)) {
      lvns.push(bins[i]!.price);
    }
  }
  return { hvns, lvns };
}

export interface PriceBand {
  readonly low: number;
  readonly high: number;
}

const meanBinVolume = (profile: VolumeProfileResult): number =>
  profile.bins.length > 0 ? profile.totalVolume / profile.bins.length : 0;

/** High-volume areas as price bands with edges: each run of neighbouring bins at or above the HVN threshold. */
export function heavyBands(profile: VolumeProfileResult): PriceBand[] {
  const threshold = meanBinVolume(profile) * HVN_MULT;
  const bands: PriceBand[] = [];
  let open: { low: number; high: number } | undefined;
  for (const bin of profile.bins) {
    if (threshold > 0 && bin.volume >= threshold) {
      open = open ? { low: open.low, high: bin.high } : { low: bin.low, high: bin.high };
    } else if (open) {
      bands.push(open);
      open = undefined;
    }
  }
  if (open) bands.push(open);
  return bands;
}

/** Share of the bins centred inside `band` that are at or below the LVN threshold, 0..1. */
export function thinBinShare(profile: VolumeProfileResult, band: PriceBand): number {
  const threshold = meanBinVolume(profile) * LVN_MULT;
  const inside = profile.bins.filter((b) => b.price > band.low && b.price < band.high);
  return inside.length > 0 ? inside.filter((b) => b.volume <= threshold).length / inside.length : 0;
}

/** Computes a Volume Profile histogram with POC, 70% VAH/VAL, HVN peaks, and LVN valleys. */
export function computeVolumeProfile(bars: readonly FlowBar[], binCount = 24): VolumeProfileResult | undefined {
  const valid = bars.filter((b) => b.v > 0 && Number.isFinite(b.l) && Number.isFinite(b.h));
  if (valid.length === 0) return undefined;
  let minP = Infinity;
  let maxP = -Infinity;
  let totalVolume = 0;
  for (const b of valid) {
    if (b.l < minP) minP = b.l;
    if (b.h > maxP) maxP = b.h;
    totalVolume += b.v;
  }
  if (totalVolume <= 0 || !Number.isFinite(minP)) return undefined;
  if (maxP <= minP) {
    const bin: VolumeProfileBin = { price: minP, low: minP, high: minP, volume: totalVolume, buyVolume: totalVolume * 0.5, sellVolume: totalVolume * 0.5 };
    return { bins: [bin], totalVolume, poc: minP, vah: minP, val: minP, hvns: [minP], lvns: [] };
  }
  const safeBins = Math.max(4, Math.min(64, Math.round(binCount)));
  const step = (maxP - minP) / safeBins;
  const bins = accumulateBins(valid, minP, step, safeBins);
  let pocIdx = 0;
  for (let i = 1; i < bins.length; i++) if (bins[i]!.volume > bins[pocIdx]!.volume) pocIdx = i;
  const [loIdx, hiIdx] = valueAreaIndices(bins, pocIdx, totalVolume);
  const { hvns, lvns } = extractNodes(bins, totalVolume / bins.length);
  return {
    bins,
    totalVolume,
    poc: bins[pocIdx]!.price,
    vah: bins[hiIdx]!.high,
    val: bins[loIdx]!.low,
    hvns,
    lvns,
  };
}

/** Computes Session Volume Profile over bars belonging to the latest UTC day. */
export function computeSessionVolumeProfile(bars: readonly FlowBar[], binCount = 24): VolumeProfileResult | undefined {
  if (bars.length === 0) return undefined;
  const latestDay = Math.floor(bars[bars.length - 1]!.t / DAY_MS);
  const sessionBars = bars.filter((b) => Math.floor(b.t / DAY_MS) === latestDay);
  return computeVolumeProfile(sessionBars.length > 0 ? sessionBars : bars, binCount);
}

function baselineAt(bars: readonly FlowBar[], i: number): { volume: number; range: number } | undefined {
  if (i < BASELINE_BARS) return undefined;
  let volume = 0;
  let range = 0;
  for (let j = i - BASELINE_BARS; j < i; j++) {
    volume += bars[j]!.v;
    range += bars[j]!.h - bars[j]!.l;
  }
  return volume > 0 && range > 0 ? { volume: volume / BASELINE_BARS, range: range / BASELINE_BARS } : undefined;
}

function absorptionAt(bar: FlowBar, idx: number, base: { volume: number; range: number }): OrderFlowMark | undefined {
  if (bar.v < base.volume * ABSORB_VOL_MULT) return undefined;
  const delta = bar.v * (2 * bar.buyR - 1);
  if (Math.abs(delta) / bar.v < ABSORB_MIN_IMBALANCE) return undefined;
  const isSellerAggression = delta < 0;
  const progress = isSellerAggression ? bar.o - bar.c : bar.c - bar.o;
  if (progress > base.range * ABSORB_MAX_PROGRESS) return undefined;
  return {
    kind: "absorb",
    dir: isSellerAggression ? "bull" : "bear",
    fromIdx: idx,
    idx,
    price: isSellerAggression ? bar.l : bar.h,
    volumeRatio: bar.v / base.volume,
  };
}

function exhaustionAt(bars: readonly FlowBar[], idx: number, base: { volume: number; range: number }): OrderFlowMark | undefined {
  const fromIdx = idx - EXHAUST_FADE_BARS + 1;
  if (fromIdx - EXHAUST_TREND_BARS < 0) return undefined;
  const bar = bars[idx]!;
  if (bar.v > base.volume * EXHAUST_VOL_MULT || bar.v <= 0) return undefined;
  const imbalance = Math.abs(2 * bar.buyR - 1);
  if (imbalance > EXHAUST_MAX_IMBALANCE) return undefined;
  for (let j = fromIdx + 1; j <= idx; j++) if (bars[j]!.v >= bars[j - 1]!.v) return undefined;
  const move = bar.c - bars[fromIdx - EXHAUST_TREND_BARS]!.c;
  if (Math.abs(move) < base.range * EXHAUST_MIN_MOVE_RANGES) return undefined;
  const slice = bars.slice(fromIdx, idx + 1);
  const isDown = move < 0;
  return {
    kind: "exhaust",
    dir: isDown ? "bull" : "bear",
    fromIdx,
    idx,
    price: isDown ? Math.min(...slice.map((b) => b.l)) : Math.max(...slice.map((b) => b.h)),
    volumeRatio: bar.v / base.volume,
  };
}

function detectSwingsAndDivergences(bars: readonly FlowBar[], cvd: readonly number[]): OrderFlowDivergence[] {
  const highs: { idx: number; price: number }[] = [];
  const lows: { idx: number; price: number }[] = [];
  for (let i = SWING_LEN; i < bars.length - SWING_LEN; i++) {
    let isHigh = true;
    let isLow = true;
    for (let k = i - SWING_LEN; k <= i + SWING_LEN; k++) {
      if (k === i) continue;
      if (bars[k]!.h >= bars[i]!.h) isHigh = false;
      if (bars[k]!.l <= bars[i]!.l) isLow = false;
    }
    if (isHigh) highs.push({ idx: i, price: bars[i]!.h });
    if (isLow) lows.push({ idx: i, price: bars[i]!.l });
  }
  const divs: OrderFlowDivergence[] = [];
  for (let k = 1; k < lows.length; k++) {
    const [a, b] = [lows[k - 1]!, lows[k]!];
    if (b.idx - a.idx <= DIVERGENCE_MAX_SPAN && b.price < a.price && cvd[b.idx]! > cvd[a.idx]!) {
      divs.push({ dir: "bull", fromIdx: a.idx, toIdx: b.idx });
    }
  }
  for (let k = 1; k < highs.length; k++) {
    const [a, b] = [highs[k - 1]!, highs[k]!];
    if (b.idx - a.idx <= DIVERGENCE_MAX_SPAN && b.price > a.price && cvd[b.idx]! < cvd[a.idx]!) {
      divs.push({ dir: "bear", fromIdx: a.idx, toIdx: b.idx });
    }
  }
  return divs.sort((a, b) => a.toIdx - b.toIdx).slice(-6);
}

/** Computes CVD, deltas, absorption/exhaustion marks, and swing-to-CVD divergences. */
export function analyzeOrderFlowSeries(bars: readonly FlowBar[]): OrderFlowSeries {
  const deltas: number[] = [];
  const cvd: number[] = [];
  const marks: OrderFlowMark[] = [];
  let running = 0;
  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i]!;
    const delta = bar.v * (2 * bar.buyR - 1);
    deltas.push(delta);
    running += delta;
    cvd.push(running);
    const base = baselineAt(bars, i);
    if (!base) continue;
    const absorb = absorptionAt(bar, i, base);
    if (absorb) {
      marks.push(absorb);
      continue;
    }
    const exhaust = exhaustionAt(bars, i, base);
    const prev = marks[marks.length - 1];
    if (exhaust && !(prev?.kind === "exhaust" && prev.idx >= exhaust.fromIdx - 1)) marks.push(exhaust);
  }
  const lookback = Math.min(5, cvd.length - 1);
  const lastCvdSlope = lookback > 0 ? (cvd[cvd.length - 1]! - cvd[cvd.length - 1 - lookback]!) / lookback : 0;
  return { deltas, cvd, marks, divergences: detectSwingsAndDivergences(bars, cvd), lastCvdSlope };
}
