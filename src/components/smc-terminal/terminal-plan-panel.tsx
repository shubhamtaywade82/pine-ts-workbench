import React, { useEffect, useState } from "react";
import styles from "./smc-terminal.module.css";
import type { SimulationState } from "./terminal-simulation";
import { computeKeyLevels, suggestPlan, type KeyLevel } from "./terminal-key-levels";
import { planMetrics, planWarnings, type TradePlan } from "./terminal-trade-plan";
import type { MarketContext } from "./terminal-market-context";
import { Tev1PlanVerdict } from "./terminal-tev1-pill";
import type { MtfRow } from "./use-multi-timeframe-bias";
import { roundTripCostBps } from "./terminal-costs";
import type { Venue } from "./terminal-venue";
import { fmtP, tickDecimals } from "./terminal-formatters";

interface PlanPanelProps {
  state: SimulationState;
  symbol: string;
  venue: Venue;
  isLive: boolean;
  curPrice: number;
  context?: MarketContext;
  mtf: MtfRow[];
  onFocusPrice: (price: number) => void;
  onPlanChange: (plan: TradePlan | undefined) => void;
}

const DEFAULT_ACCOUNT = 1000;
const DEFAULT_RISK_PCT = 1;

function LevelRow({ level, decimals, onFocus }: { level: KeyLevel; decimals: number; onFocus: (p: number) => void }): React.JSX.Element {
  const sign = level.distPct >= 0 ? "+" : "";
  return (
    <button type="button" className={`${styles.planLevel} ${level.isStructural ? styles.planStructural : ""}`} onClick={() => onFocus(level.price)}>
      <span>{level.label}</span>
      <span>{fmtP(level.price, decimals)}</span>
      <span className={level.distPct >= 0 ? styles.up : styles.dn}>{sign}{level.distPct.toFixed(2)}% · {Math.abs(level.distAtr).toFixed(1)} ATR</span>
    </button>
  );
}

function PlanField({ label, value, onChange, step }: { label: string; value: string; onChange: (v: string) => void; step: number }): React.JSX.Element {
  return (
    <label className={styles.planField}>
      <span>{label}</span>
      <input type="number" step={step} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

/** Nearest levels around price, and a risk-first planner that draws entry, stop and target on the chart. */
export function TerminalPlanPanel({ state, symbol, venue, isLive, curPrice, context, mtf, onFocusPrice, onPlanChange }: PlanPanelProps): React.JSX.Element {
  const decimals = tickDecimals(state.tick);
  const floor = Math.floor(state.playhead);
  const levels = computeKeyLevels(state, floor, curPrice);
  const [side, setSide] = useState<"long" | "short">(state.plan?.side ?? "long");
  const [entry, setEntry] = useState(state.plan ? String(state.plan.entry) : "");
  const [stop, setStop] = useState(state.plan ? String(state.plan.stop) : "");
  const [target, setTarget] = useState(state.plan ? String(state.plan.target) : "");
  const [account, setAccount] = useState(String(DEFAULT_ACCOUNT));
  const [riskPct, setRiskPct] = useState(String(DEFAULT_RISK_PCT));

  useEffect(() => {
    if (!state.plan) return;
    setSide(state.plan.side);
    setEntry(state.plan.entry.toFixed(decimals));
    setStop(state.plan.stop.toFixed(decimals));
    setTarget(state.plan.target.toFixed(decimals));
  }, [state.plan, decimals]);

  const plan: TradePlan = { side, entry: Number(entry), stop: Number(stop), target: Number(target) };
  const costBps = roundTripCostBps(venue);
  const metrics = planMetrics(plan, Number(account), Number(riskPct) / 100, costBps);
  const warnings = planWarnings({ plan, metrics, levels, context, mtf, riskPercent: Number(riskPct), funding: state.perp?.funding });
  useEffect(() => { onPlanChange(metrics.isValid ? plan : undefined); }, [side, entry, stop, target, metrics.isValid]);

  const fill = (next: TradePlan): void => {
    setSide(next.side);
    setEntry(next.entry.toFixed(decimals));
    setStop(next.stop.toFixed(decimals));
    setTarget(next.target.toFixed(decimals));
  };
  const clear = (): void => { setEntry(""); setStop(""); setTarget(""); };

  return (
    <div className={styles.sigPanel}>
      <div className={styles.sigIntro}>NEAREST LEVELS · bold = structural (where stops and targets belong)</div>
      <div className={styles.planLadder}>
        {[...levels.above].reverse().map((l) => <LevelRow key={`a${l.label}${l.price}`} level={l} decimals={decimals} onFocus={onFocusPrice} />)}
        <div className={styles.planNow}>{fmtP(curPrice, decimals)} · ATR {fmtP(levels.atr, decimals)}</div>
        {levels.below.map((l) => <LevelRow key={`b${l.label}${l.price}`} level={l} decimals={decimals} onFocus={onFocusPrice} />)}
      </div>
      <div className={styles.sigIntro}>TRADE PLAN · risk first</div>
      <div className={styles.chips}>
        {(["long", "short"] as const).map((s) => (
          <button key={s} type="button" className={`${styles.chipBtn} ${side === s ? styles.chipBtnOn : ""}`} onClick={() => fill(suggestPlan(s, curPrice, levels))}>
            {s === "long" ? "▲ LONG" : "▼ SHORT"} from levels
          </button>
        ))}
      </div>
      <div className={styles.planGrid}>
        <PlanField label="ENTRY" value={entry} onChange={setEntry} step={state.tick} />
        <PlanField label="STOP" value={stop} onChange={setStop} step={state.tick} />
        <PlanField label="TARGET" value={target} onChange={setTarget} step={state.tick} />
        <PlanField label="ACCOUNT" value={account} onChange={setAccount} step={100} />
        <PlanField label="RISK %" value={riskPct} onChange={setRiskPct} step={0.25} />
        <button type="button" className={styles.ctl} onClick={clear}>CLEAR</button>
      </div>
      {metrics.problem && entry && <div className={styles.planProblem}>{metrics.problem}</div>}
      {warnings.length > 0 && (
        <div className={styles.planWarnings}>
          <div className={styles.sigIntro}>CONFLICTS TO WEIGH</div>
          {warnings.map((w) => <div key={w}>⚠ {w}</div>)}
        </div>
      )}
      {metrics.isValid && <Tev1PlanVerdict plan={plan} symbol={symbol} state={state} context={context} isLive={isLive} />}
      {metrics.isValid && (
        <div className={styles.planOut}>
          <span>Risk</span><b>{metrics.riskPct.toFixed(2)}%</b>
          <span>Reward</span><b>{metrics.rewardPct.toFixed(2)}%</b>
          <span>R:R</span><b>{metrics.rr.toFixed(2)} <i>({metrics.netRr.toFixed(2)} after {costBps} bps fees)</i></b>
          <span>Size</span><b>{metrics.units.toFixed(4)} · ${metrics.notional.toFixed(0)}</b>
          <span>Max loss</span><b>${metrics.riskAmount.toFixed(2)} + ${metrics.feeAmount.toFixed(2)} fees</b>
        </div>
      )}
    </div>
  );
}
