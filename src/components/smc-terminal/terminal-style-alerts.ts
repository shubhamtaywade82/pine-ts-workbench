import type { ChartInterval } from "@/lib/public-binance-feed";
import type { MtfRow } from "./use-multi-timeframe-bias";

export type TradingStyle = "SCALP" | "INTRADAY" | "SWING";
export type StyleState = "BULLISH" | "BEARISH" | "NONE";

/** Each style reads an entry timeframe under the next one up; it is aligned when both carry the same directional bias. */
export const TRADING_STYLES: ReadonlyArray<{ style: TradingStyle; entry: ChartInterval; context: ChartInterval }> = [
  { style: "SCALP", entry: "5m", context: "15m" },
  { style: "INTRADAY", entry: "15m", context: "1h" },
  { style: "SWING", entry: "1h", context: "4h" },
];

// Measured on BTC/SOL perps over 4 days: SCALP alignment changed 13–19 times a day raw, 7–10 once a new state had to
// hold for two entry-bar closes. INTRADAY and SWING barely flap, so the same rule costs them nothing.
const CONFIRM_READS = 2;

export interface StyleTracker {
  /** The last confirmed state; undefined until the first one is confirmed (that one is a baseline, not news). */
  stable?: StyleState;
  candidate?: StyleState;
  reads: number;
}

export const EMPTY_STYLE_TRACKER: StyleTracker = { reads: 0 };

/** The style's alignment from the per-timeframe biases; undefined while either timeframe has no read yet. */
export function styleStateOf(rows: readonly MtfRow[], entry: ChartInterval, context: ChartInterval): StyleState | undefined {
  const [a, b] = [rows.find((r) => r.interval === entry)?.bias, rows.find((r) => r.interval === context)?.bias];
  if (!a || !b) return undefined;
  return a === b && (a === "BULLISH" || a === "BEARISH") ? a : "NONE";
}

/** Takes one read at an entry-timeframe bar close; reports a change once a different state has held for two reads. */
export function stepStyle(tracker: StyleTracker, state: StyleState): { tracker: StyleTracker; change?: { from: StyleState; to: StyleState } } {
  const reads = state === tracker.candidate ? tracker.reads + 1 : 1;
  const next: StyleTracker = { stable: tracker.stable, candidate: state, reads };
  if (reads < CONFIRM_READS || state === tracker.stable) return { tracker: next };
  if (tracker.stable === undefined) return { tracker: { ...next, stable: state } };
  return { tracker: { ...next, stable: state }, change: { from: tracker.stable, to: state } };
}
