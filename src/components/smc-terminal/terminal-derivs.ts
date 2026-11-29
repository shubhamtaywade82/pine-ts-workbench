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
