import React from "react";
import styles from "./smc-terminal.module.css";
import type { MarkPrice } from "@/lib/binance-perp-feed";
import { fmtP } from "./terminal-formatters";
import { basisBps, fundingCountdown, fundingPct, isMarkStale } from "./terminal-derivs";

interface Props {
  mark?: MarkPrice;
  last: number;
  decimals: number;
}

/** Mark, index, funding (with countdown) and basis for a perpetual. Greyed out when the stream goes quiet. */
export function DerivsChips({ mark, last, decimals }: Props): React.JSX.Element | null {
  if (!mark) return <span className={styles.derivs}><i>MARK …</i></span>;
  const now = Date.now();
  const stale = isMarkStale(mark.eventTime, now);
  const basis = basisBps(last, mark.index);
  return (
    <span className={`${styles.derivs} ${stale ? styles.derivsStale : ""}`} title={stale ? "Mark-price stream is not updating" : "Binance USDⓈ-M mark-price stream, 1s"}>
      <span title="Mark price: used for liquidations and unrealised P&L"><i>MARK</i> {fmtP(mark.mark, decimals)}</span>
      <span title="Index price: average of spot prices across exchanges"><i>INDEX</i> {fmtP(mark.index, decimals)}</span>
      <span title="Funding rate for this period: positive means longs pay shorts" className={mark.funding >= 0 ? styles.up : styles.dn}>
        <i>FUNDING</i> {fundingPct(mark.funding)} <i>{fundingCountdown(mark.nextFundingTime, now)}</i>
      </span>
      <span title="Last price against the index, in basis points" className={basis >= 0 ? styles.up : styles.dn}><i>BASIS</i> {basis >= 0 ? "+" : ""}{basis.toFixed(1)} bps</span>
    </span>
  );
}
