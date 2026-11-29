import React from "react";
import styles from "./smc-terminal.module.css";
import type { PositioningRead } from "./terminal-positioning";

const PERIOD_MINUTES: Record<string, number> = { "5m": 5, "15m": 15, "30m": 30, "1h": 60, "4h": 240 };
const QUADRANT_HELP: Record<string, string> = {
  "LONGS OPENING": "Price and open interest both rising: new longs are being opened.",
  "SHORTS OPENING": "Price falling while open interest rises: new shorts are being opened.",
  "SHORT COVERING": "Price rising while open interest falls: shorts are closing.",
  "LONGS CLOSING": "Price and open interest both falling: longs are closing or being liquidated.",
  QUIET: "Price or open interest has barely moved.",
};

/** Open interest in contracts: 7.65M rather than 7653.7k. */
const fmtOi = (v: number): string => (v >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}k` : v.toFixed(0));

const span = (read: PositioningRead): string => {
  const minutes = (PERIOD_MINUTES[read.period] ?? 5) * read.lookback;
  return minutes >= 60 ? `${minutes / 60}h` : `${minutes}m`;
};

/** Open interest, who is acting, crowding and taker split for a perpetual, in one line under the timeframe row. */
export function PositioningStrip({ read }: { read?: PositioningRead }): React.JSX.Element | null {
  if (!read) return null;
  const sign = (v: number): string => `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
  return (
    <div className={styles.posStrip} title={`${QUADRANT_HELP[read.quadrant]}\nBinance USDⓈ-M statistics, ${read.period} periods. Context, not a prediction.`}>
      <span><i>OI</i> {fmtOi(read.oi)} <span className={read.oiChangePct >= 0 ? styles.up : styles.dn}>{sign(read.oiChangePct)}</span> <i>/{span(read)}</i></span>
      <b className={read.quadrant === "QUIET" ? styles.sigMuted : read.quadrant.includes("LONGS OPENING") || read.quadrant === "SHORT COVERING" ? styles.up : styles.dn}>{read.quadrant}</b>
      {read.globalRatio !== undefined && <span title="Accounts long ÷ short, all traders"><i>L/S</i> {read.globalRatio.toFixed(2)}</span>}
      {read.topRatio !== undefined && <span title="Position size long ÷ short, top traders"><i>TOP</i> {read.topRatio.toFixed(2)}</span>}
      {read.takerBuyShare !== undefined && <span title="Share of taker volume buying, last period"><i>TAKER BUY</i> {(read.takerBuyShare * 100).toFixed(0)}%</span>}
    </div>
  );
}
