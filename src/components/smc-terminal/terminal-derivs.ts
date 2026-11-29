import type { PositioningRead } from "./terminal-positioning";

// A 1-second stream silent this long is not current; its numbers are shown greyed out rather than trusted.
export const MARK_STALE_MS = 5_000;
const BPS = 10_000;

/** Last price against the index, in basis points: positive when the perpetual trades rich to spot. */
export const basisBps = (last: number, index: number): number => (index > 0 ? ((last - index) / index) * BPS : 0);

export const isMarkStale = (eventTime: number, now: number): boolean => now - eventTime > MARK_STALE_MS;

/** "03:12:09" until the next funding; "00:00:00" once it is due. */
export function fundingCountdown(nextFundingTime: number, now: number): string {
  const left = Math.max(0, Math.floor((nextFundingTime - now) / 1000));
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${pad(Math.floor(left / 3600))}:${pad(Math.floor((left % 3600) / 60))}:${pad(left % 60)}`;
}

/** Funding as a signed percentage with four decimals, e.g. "+0.0100%". */
export const fundingPct = (rate: number): string => `${rate >= 0 ? "+" : ""}${(rate * 100).toFixed(4)}%`;

/** Perpetual-only context the AI facts and the plan checker can quote. */
export interface PerpContext {
  /** Current funding rate as a fraction per period. */
  funding?: number;
  basisBps?: number;
  positioning?: PositioningRead;
}

// Funding beyond this (0.05% per period, five times the usual 0.01%) means one side is crowded and paying to stay in.
export const CROWDED_FUNDING = 0.0005;

/** One plain sentence on the perpetual's positioning, or undefined on spot. */
export function describePerp(p: PerpContext | undefined): string | undefined {
  if (!p || (p.funding === undefined && !p.positioning)) return undefined;
  const parts: string[] = [];
  if (p.funding !== undefined) parts.push(`funding ${fundingPct(p.funding)} per period (${p.funding > 0 ? "longs pay shorts" : p.funding < 0 ? "shorts pay longs" : "flat"})`);
  if (p.basisBps !== undefined) parts.push(`basis ${p.basisBps >= 0 ? "+" : ""}${p.basisBps.toFixed(1)} bps against the index`);
  const pos = p.positioning;
  if (pos) {
    parts.push(`open interest ${pos.oiChangePct >= 0 ? "+" : ""}${pos.oiChangePct.toFixed(1)}% over ${pos.lookback} ${pos.period} periods (${pos.quadrant.toLowerCase()})`);
    if (pos.globalRatio !== undefined) parts.push(`accounts long/short ${pos.globalRatio.toFixed(2)}`);
    if (pos.takerBuyShare !== undefined) parts.push(`taker buy ${(pos.takerBuyShare * 100).toFixed(0)}% last period`);
  }
  return `Perpetual: ${parts.join("; ")}.`;
}
