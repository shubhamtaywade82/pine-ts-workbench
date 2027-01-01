import React from "react";
import { netRewardRisk, runNetBps, type LiquiditySetup, type NoTrade, type TradeExit } from "@/lib/liquidity-run";
import type { LiquidityRunItem, LiquidityRunView } from "./terminal-liquidity-run";
import type { TradePlan } from "./terminal-trade-plan";
import { fmtP } from "./terminal-formatters";
import styles from "./smc-terminal.module.css";

interface Props {
  view: LiquidityRunView;
  costBps: number;
  decimals: number;
  onFocusPrice: (price: number) => void;
  onApplyPlan: (plan: TradePlan) => void;
}

const HOUR_MS = 3_600_000;

const ENDED: Record<TradeExit | NoTrade, string> = {
  TARGET: "hit its target",
  STOP: "hit its stop",
  BACK_INSIDE: "closed back inside the busy zone",
  TIME: "timed out",
  FAILED_RETEST: "fell back into the busy zone before entry",
  NO_RETEST: "never pulled back",
  RAN_AWAY: "ran along the road without a pullback",
  NO_HOLD: "did not hold the retest",
  LOW_NET_RR: "reward did not cover costs",
};

const STEP: Record<Exclude<LiquiditySetup["phase"], "DONE">, string> = {
  BREAK: "Broke out, waiting for the pullback",
  RETEST: "Pulled back, waiting for the hold",
  OPEN: "Triggered",
};

type ChecklistProps = Omit<Props, "view" | "costBps"> & { item: LiquidityRunItem; atr: number };

/** Road, thin book, pullback and hold, exit: one road's checklist. */
function Checklist({ item, atr, decimals, onFocusPrice, onApplyPlan }: ChecklistProps): React.JSX.Element {
  const { road, setup, book } = item;
  const price = (p: number): string => fmtP(p, decimals);
  const open = setup?.phase === "OPEN" ? setup : undefined;
  const unit = setup?.atr ?? atr;

  return (
    <>
      <div className={styles.planOut}>
        <span>1. Open road</span>
        <b className={road.dir === 1 ? styles.up : styles.dn}>
          {road.dir === 1 ? "▲ LONG" : "▼ SHORT"}{unit > 0 ? ` · ${(Math.abs(road.jam - road.edge) / unit).toFixed(1)} ATR` : ""} · {Math.round(road.thinShare * 100)}% thin bins
        </b>
        <span>Thin book</span>
        <b>{book ? `${book.isThin ? "Yes" : "No"} · ${book.ratio.toFixed(2)}× the busy zone's resting size` : "Not covered by the live book"}</b>
        <span>2. Pull and hold</span>
        <b>{setup && setup.phase !== "DONE" ? STEP[setup.phase] : "Waiting for a close beyond the edge"}</b>
        <span>3. Exit</span>
        <b>{price(setup?.target ?? road.jam)}{open ? ` · stop ${price(open.stop!)} · ${open.netRr!.toFixed(2)}R after costs` : ""}</b>
      </div>
      <div className={styles.chips}>
        <button type="button" className={styles.chipBtn} onClick={() => onFocusPrice(road.edge)}>EDGE {price(road.edge)}</button>
        <button type="button" className={styles.chipBtn} onClick={() => onFocusPrice(road.jam)}>NEXT BUSY ZONE {price(road.jam)}</button>
      </div>
      {open && (
        <button
          type="button"
          className={`${styles.ctl} ${styles.ctlOn}`}
          onClick={() => onApplyPlan({ side: open.dir === 1 ? "long" : "short", entry: open.entry!, stop: open.stop!, target: open.target })}
        >
          APPLY LRLR {open.dir === 1 ? "LONG" : "SHORT"} TO CHART PLAN
        </button>
      )}
    </>
  );
}

/** The liquidity-run checklist for every unfinished setup and watched road, and how the last setup ended. */
export function TerminalLiquidityRunPanel({ view, costBps, decimals, onFocusPrice, onApplyPlan }: Props): React.JSX.Element {
  const { result, items } = view;
  const last = [...result.setups].reverse().find((s) => s.phase === "DONE");

  return (
    <>
      <div className={styles.sigIntro}>
        LIQUIDITY RUN (LRLR) · profile of {(result.coverageMs / HOUR_MS).toFixed(1)}h · net of {costBps} bps
      </div>
      {!result.hasProfile && items.length === 0 && (
        <div className={styles.sigIntro}>Needs 12h of loaded bars and at least 48 in the 24h window, so it is off on 1s and on 1h or slower.</div>
      )}
      {result.hasProfile && items.length === 0 && <div className={styles.sigIntro}>No open road from where price sits.</div>}
      {items.map((item) => (
        <Checklist key={item.road.dir} item={item} atr={result.atr} decimals={decimals} onFocusPrice={onFocusPrice} onApplyPlan={onApplyPlan} />
      ))}
      {last?.end && (
        <div className={styles.sigIntro}>
          Last {last.dir === 1 ? "long" : "short"} setup {ENDED[last.end]}
          {last.exit !== undefined ? ` (${runNetBps(last.dir, last.entry!, last.exit, costBps).toFixed(0)} bps net)` : ""}
          {last.end === "LOW_NET_RR" ? ` (${netRewardRisk(last.dir, last.entry!, last.stop!, last.target, costBps).toFixed(2)}R)` : ""}.
        </div>
      )}
    </>
  );
}
