import React from "react";
import type { FlowReadSnapshot } from "@/lib/flowread-engine";
import type { TradePlan } from "./terminal-trade-plan";
import { fmtP } from "./terminal-formatters";
import { TerminalLiquidityRunPanel } from "./terminal-liquidity-run-panel";
import type { LiquidityRunView } from "./terminal-liquidity-run";
import styles from "./smc-terminal.module.css";

interface Props {
  snapshot?: FlowReadSnapshot;
  liquidityRun: LiquidityRunView;
  costBps: number;
  decimals: number;
  onFocusPrice: (price: number) => void;
  onApplyPlan: (plan: TradePlan) => void;
}

const fmtUsd = (v: number): string =>
  Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : Math.abs(v) >= 1e3 ? `${(v / 1e3).toFixed(1)}k` : v.toFixed(0);

/** 3-Step FlowRead Strategy, Volume Profile, Crypto Options Greeks, and 6-Factor Crash Risk tab. */
export function TerminalFlowReadPanel({ snapshot, liquidityRun, costBps, decimals, onFocusPrice, onApplyPlan }: Props): React.JSX.Element {
  if (!snapshot) return <div className={styles.sigPanel}><div className={styles.sigIntro}>Waiting for bar history…</div></div>;
  const { context, location, confirmation, crashRisk, options, sessionVp, rollingVp, plan } = snapshot;
  const vp = sessionVp ?? rollingVp;
  const sigCls = confirmation.signal === "LONG_TRIGGER" ? styles.up : confirmation.signal === "SHORT_TRIGGER" ? styles.dn : styles.sigMuted;

  return (
    <div className={styles.sigPanel}>
      <div className={styles.sigIntro}>
        FLOWREAD v1.0 · <b className={sigCls}>{confirmation.signal}</b> · {snapshot.mode === "OPTIONS_ENHANCED" ? "OPTIONS + FUTURES" : "FUTURES ONLY"}
      </div>
      <div className={styles.planOut}>
        <span>1. Context</span><b>{context.bias} · {context.vaPosition}</b>
        <span>Gamma Regime</span><b>{context.gammaRegime}</b>
        <span>2. Location</span><b>{location.zone}{location.atLvn ? " (LVN)" : ""}</b>
        <span>3. Matrix Rule</span><b>{confirmation.matrixRule}</b>
        <span>CVD Slope</span><b className={snapshot.orderFlow.lastCvdSlope >= 0 ? styles.up : styles.dn}>{snapshot.orderFlow.lastCvdSlope >= 0 ? "+" : ""}{snapshot.orderFlow.lastCvdSlope.toFixed(1)}</b>
      </div>

      {vp && (
        <>
          <div className={styles.sigIntro}>VOLUME PROFILE ({sessionVp ? "SESSION UTC" : "ROLLING"}) · click to focus</div>
          <div className={styles.chips}>
            <button type="button" className={styles.chipBtn} onClick={() => onFocusPrice(vp.poc)}>POC {fmtP(vp.poc, decimals)}</button>
            <button type="button" className={styles.chipBtn} onClick={() => onFocusPrice(vp.vah)}>VAH {fmtP(vp.vah, decimals)}</button>
            <button type="button" className={styles.chipBtn} onClick={() => onFocusPrice(vp.val)}>VAL {fmtP(vp.val, decimals)}</button>
            {vp.lvns.slice(0, 3).map((lvn) => (
              <button key={lvn} type="button" className={styles.chipBtn} onClick={() => onFocusPrice(lvn)}>LVN {fmtP(lvn, decimals)}</button>
            ))}
          </div>
        </>
      )}

      <TerminalLiquidityRunPanel view={liquidityRun} costBps={costBps} decimals={decimals} onFocusPrice={onFocusPrice} onApplyPlan={onApplyPlan} />

      <div className={styles.sigIntro}>OPTIONS POSITIONING {options?.optionsAvailable ? `(${options.methodology})` : "· UNAVAILABLE"}</div>
      {options?.optionsAvailable ? (
        <div className={styles.planOut}>
          <span>Net GEX</span><b>${fmtUsd(options.netGexUsd)}</b>
          <span>Net DEX</span><b>${fmtUsd(options.netDexUsd)}</b>
          <span>Charm / Day</span><b>${fmtUsd(options.netCharmUsdPerDay)}</b>
          <span>Vanna / 1% IV</span><b>${fmtUsd(options.netVannaUsdPerVolPct)}</b>
          <span>Gamma Flip</span><b>{options.gammaFlip ? fmtP(options.gammaFlip, decimals) : "—"}</b>
          <span>Put / Call Wall</span><b>{options.putWall ?? "—"} / {options.callWall ?? "—"}</b>
          <span>{options.dvol !== undefined ? "Deribit DVOL" : "ATM IV"}</span>
          <b>{(options.dvol ?? options.atmIvPct ?? 0).toFixed(1)}% {options.dvolTrend ?? ""}</b>
        </div>
      ) : (
        <div className={styles.sigIntro}>No active options chain for this contract; using Futures-Only baseline.</div>
      )}

      <div className={styles.sigIntro}>
        CRASH RISK FILTER · <b className={crashRisk.score >= 4 ? styles.dn : styles.up}>{crashRisk.score}/6 ({crashRisk.level})</b>
      </div>
      <div className={styles.aiFacts}>
        {crashRisk.factors.map((f) => (
          <div key={f.id} style={{ color: f.triggered ? "var(--ask)" : f.available ? "var(--muted)" : "var(--faint)" }}>
            {f.triggered ? "■" : "□"} {f.label}{!f.available ? " (n/a)" : ""}
          </div>
        ))}
        {crashRisk.cryptoAccelerators.map((acc) => (
          <div key={acc} style={{ color: "var(--amber)" }}>⚠ {acc}</div>
        ))}
      </div>

      {plan && (
        <div className={styles.planOut}>
          <span>Setup</span><b className={plan.side === "long" ? styles.up : styles.dn}>{plan.side.toUpperCase()} ({plan.rr.toFixed(2)}R)</b>
          <span>Entry / SL / TP</span><b>{fmtP(plan.entry, decimals)} / {fmtP(plan.stop, decimals)} / {fmtP(plan.target, decimals)}</b>
          <button
            type="button"
            className={`${styles.ctl} ${styles.ctlOn}`}
            onClick={() => onApplyPlan({ side: plan.side, entry: plan.entry, stop: plan.stop, target: plan.target })}
          >
            APPLY TO CHART PLAN
          </button>
        </div>
      )}
    </div>
  );
}
