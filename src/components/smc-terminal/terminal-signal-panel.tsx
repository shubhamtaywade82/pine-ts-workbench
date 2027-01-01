import React, { useEffect, useMemo, useState } from "react";
import { fetchDeepHistoryBars } from "@/lib/public-binance-feed";
import styles from "./smc-terminal.module.css";
import type { SimulationState } from "./terminal-simulation";
import { TF_TO_INTERVAL, type Bar } from "./terminal-types";
import { convertBars } from "./use-binance-live";
import { VENUE_FEEDS, type Venue } from "./terminal-venue";
import { roundTripCostBps } from "./terminal-costs";
import {
  HORIZONS, MIN_SAMPLES, evaluateLiquidityRuns, evaluateSignals, verdictOf, type LiquidityRunStat, type SignalStat, type SignalVerdict,
} from "./terminal-signal-stats";

const DEEP_BARS = 5000;
const VERDICT_LABEL: Record<SignalVerdict, string> = { edge: "EDGE?", "no-edge": "NO EDGE", "too-few": `n<${MIN_SAMPLES}` };
const VERDICT_CLASS: Record<SignalVerdict, string> = { edge: styles.verdictEdge, "no-edge": styles.verdictNone, "too-few": styles.verdictFew };

function SignalRow({ stat }: { stat: SignalStat }): React.JSX.Element {
  const verdict = verdictOf(stat);
  const interval = `95% range ${stat.ciLowPct.toFixed(0)}–${stat.ciHighPct.toFixed(0)}%`;
  return (
    <div className={styles.sigRow} title={`${interval}. ${stat.isConsistent ? "Both halves of history agree." : "The two halves of history disagree."}`}>
      <span className={stat.dir === 1 ? styles.up : styles.dn}>{stat.name} {stat.dir === 1 ? "▲" : "▼"}</span>
      <span>{stat.n}</span>
      <span>{stat.hitPct.toFixed(0)}%</span>
      <span className={styles.sigMuted}>{stat.baselineHitPct.toFixed(0)}%</span>
      <span className={stat.avgNetBps >= 0 ? styles.up : styles.dn}>{stat.avgNetBps >= 0 ? "+" : ""}{stat.avgNetBps.toFixed(0)}</span>
      <span className={`${styles.verdict} ${VERDICT_CLASS[verdict]}`}>{VERDICT_LABEL[verdict]}</span>
    </div>
  );
}

function LiquidityRunRow({ stat }: { stat: LiquidityRunStat }): React.JSX.Element {
  const { exits } = stat;
  return (
    <div className={styles.planOut}>
      <span>Side</span><b className={stat.dir === 1 ? styles.up : styles.dn}>LRLR {stat.dir === 1 ? "▲" : "▼"} · {stat.n} trades{stat.n < MIN_SAMPLES ? ` · too few (n<${MIN_SAMPLES})` : ""}</b>
      <span>Won</span><b>{stat.hitPct.toFixed(0)}% <i>(95% range {stat.ciLowPct.toFixed(0)}–{stat.ciHighPct.toFixed(0)}%{stat.breakevenPct === undefined ? "" : `, break-even ${stat.breakevenPct.toFixed(0)}%`})</i></b>
      <span>Average</span><b className={stat.avgNetBps >= 0 ? styles.up : styles.dn}>{stat.avgNetBps >= 0 ? "+" : ""}{stat.avgNetBps.toFixed(0)} bps · {stat.avgR.toFixed(2)}R</b>
      <span>Exits</span><b>{exits.TARGET} target · {exits.STOP} stop · {exits.BACK_INSIDE} back inside · {exits.TIME} time</b>
    </div>
  );
}

/** Back-tests every signal the chart draws on the loaded history, against the same trade taken on every bar. */
export function TerminalSignalPanel({ state, symbol, venue, isLive }: { state: SimulationState; symbol: string; venue: Venue; isLive: boolean }): React.JSX.Element {
  const [horizon, setHorizon] = useState<number>(6);
  const [deep, setDeep] = useState<{ bars: Bar[] | null; status: "idle" | "loading" | "error" }>({ bars: null, status: "idle" });
  // Deeper history belongs to one symbol and timeframe, so switching either discards it.
  useEffect(() => setDeep({ bars: null, status: "idle" }), [symbol, venue, state.tf]);
  const bars = deep.bars ?? state.bars;
  const count = deep.bars ? deep.bars.length - 1 : Math.floor(state.playhead);
  const costBps = roundTripCostBps(venue);
  const stats = useMemo(() => evaluateSignals(bars, count, horizon, costBps), [bars, count, horizon, costBps]);

  const runStats = useMemo(() => evaluateLiquidityRuns(bars, count, costBps), [bars, count, costBps]);

  const loadDeep = (): void => {
    const interval = TF_TO_INTERVAL[state.tf];
    if (!interval) return;
    setDeep({ bars: null, status: "loading" });
    fetchDeepHistoryBars(symbol, interval, DEEP_BARS, VENUE_FEEDS[venue].fetchBars)
      .then((raw) => setDeep({ bars: convertBars(raw), status: "idle" }))
      .catch(() => setDeep({ bars: null, status: "error" }));
  };

  return (
    <div className={styles.sigPanel}>
      <div className={styles.sigIntro}>
        Each signal drawn on this chart, replayed on the last {count} bars: enter at the signal bar's close, exit after
        {" "}<b>{horizon}</b> bars, net of {costBps} bps costs. <b>Base</b> is the win rate of the same side on every bar.
      </div>
      <div className={styles.chips}>
        {HORIZONS.map((h) => (
          <button key={h} type="button" className={`${styles.chipBtn} ${h === horizon ? styles.chipBtnOn : ""}`} onClick={() => setHorizon(h)}>{h} bars</button>
        ))}
      </div>
      {isLive && (
        <button type="button" className={styles.ctl} disabled={deep.status === "loading"} onClick={loadDeep}>
          {deep.status === "loading" ? "LOADING HISTORY…" : deep.status === "error" ? "FAILED · RETRY" : deep.bars ? `TESTED ${deep.bars.length} BARS · RELOAD` : `TEST ${DEEP_BARS} BARS (MORE EVIDENCE)`}
        </button>
      )}
      <div className={`${styles.sigRow} ${styles.sigHead}`}>
        <span>SIGNAL</span><span>N</span><span>WIN</span><span>BASE</span><span>NET bps</span><span>VERDICT</span>
      </div>
      {stats.length === 0 && <div className={styles.sigIntro}>No signals fired in this history yet.</div>}
      {stats.map((s) => <SignalRow key={`${s.name}${s.dir}`} stat={s} />)}
      <div className={styles.sigIntro}>
        LIQUIDITY RUN AT ITS OWN STOP AND TARGET · net of {costBps} bps. Candle volume is spread across each bar's range,
        so this screens setups and does not prove an edge.
      </div>
      {runStats.length === 0 && <div className={styles.sigIntro}>No liquidity-run trade has exited in this history.</div>}
      {runStats.map((s) => <LiquidityRunRow key={s.dir} stat={s} />)}
      <div className={styles.sigIntro}>
        EDGE? needs {MIN_SAMPLES}+ non-overlapping trades, a win rate clearly above base, positive net return and both halves of history agreeing.
        One symbol and ~1000 bars is weak evidence: treat it as a filter for ideas to test further, not as advice.
      </div>
    </div>
  );
}
