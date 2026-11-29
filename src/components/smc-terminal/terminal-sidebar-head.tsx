import React from "react";
import styles from "./smc-terminal.module.css";
import type { SimulationState } from "./terminal-simulation";
import { bookBalance, type MarketContext } from "./terminal-market-context";
import { ContextStrip, MtfStrip } from "./terminal-context-badge";
import { Tev1Pill } from "./terminal-tev1-pill";
import { PositioningStrip } from "./terminal-positioning-strip";
import type { PositioningRead } from "./terminal-positioning";
import type { Tev1Read } from "./terminal-tev1";
import type { MtfRow } from "./use-multi-timeframe-bias";
import { fmtP as fmtPrice, fmtS, tickDecimals } from "./terminal-formatters";

interface SidebarHeadProps {
  state: SimulationState;
  curPrice: number;
  mid: number;
  isHalted: boolean;
  isOpen: boolean;
  context?: MarketContext;
  mtf: MtfRow[];
  activeInterval?: string;
  tev1?: Tev1Read;
  positioning?: PositioningRead;
  onClose: () => void;
}

export function TerminalSidebarHead({
  state, curPrice, mid, isHalted, isOpen, context, mtf, activeInterval, tev1, positioning, onClose,
}: SidebarHeadProps): React.JSX.Element {
  const fmtP = (p: number): string => fmtPrice(p, tickDecimals(state.tick));
  const isLive = state.playhead >= state.bars.length - 1.01;
  const bestBid = Math.floor(curPrice / state.tick) * state.tick;

  const { bids: bidsTotal, asks: asksTotal } = bookBalance(state.book, state.tick, curPrice);
  const totalBook = bidsTotal + asksTotal || 1;

  return (
    <div className={styles.sbHead}>
      <div className={styles.sbTitle}>
        <span className={`${styles.statusDot} ${isHalted ? styles.dotHalted : isLive ? "" : styles.dotReplay}`} />
        <b>CONFLUENCE ENGINE</b>
        <span style={{ color: "var(--faint)" }}>v9.0</span>
        <span style={{ marginLeft: "auto", fontSize: 9, color: isHalted ? "var(--danger)" : isLive ? "var(--lime)" : "var(--amber)" }}>
          {isHalted ? "HALTED" : isLive ? "LIVE" : "REPLAY"}
        </span>
        <button type="button" onClick={onClose} style={{ marginLeft: 8, cursor: "pointer", display: isOpen ? "block" : "none" }}>✕</button>
      </div>
      <div className={styles.spot}>
        <span className={`${styles.spotPrice} ${curPrice >= mid ? styles.up : styles.dn}`}>{fmtP(curPrice)}</span>
        <span className={styles.spotSpread}>spread {fmtP(state.tick)} · bid {fmtP(bestBid)} / ask {fmtP(bestBid + state.tick)}</span>
      </div>
      <ContextStrip context={context} />
      <MtfStrip rows={mtf} activeInterval={activeInterval} />
      <PositioningStrip read={positioning} />
      <Tev1Pill read={tev1} />
      <div className={styles.totalsBar}>
        <i className={styles.bidBar} style={{ width: `${(bidsTotal / totalBook) * 100}%` }} />
        <i className={styles.askBar} style={{ width: `${(asksTotal / totalBook) * 100}%` }} />
      </div>
      <div className={styles.totalsLabel} title="Resting size within 0.5% of price">
        <span style={{ color: "var(--bid)" }}>bids {fmtS(bidsTotal)}</span>
        <span style={{ color: "var(--ask)" }}>asks {fmtS(asksTotal)}</span>
      </div>
    </div>
  );
}
