import React, { useEffect, useState } from "react";
import styles from "./smc-terminal.module.css";
import { buildTev1Snapshot, candidateOf, requestTev1, type Tev1Read } from "./terminal-tev1";
import type { SimulationState } from "./terminal-simulation";
import type { MarketContext } from "./terminal-market-context";
import type { TradePlan } from "./terminal-trade-plan";

const pct = (v?: number): string => (v === undefined ? "" : ` ${(v * 100).toFixed(0)}%`);

/** The local decision model's latest read. Labelled experimental: it has not shown it can tell good setups from bad. */
export function Tev1Pill({ read }: { read?: Tev1Read }): React.JSX.Element | null {
  if (!read) return null;
  if (read.error) return <div className={styles.tev1Pill} title={read.error}><b>TEV1</b> offline</div>;
  const title = [
    `Regime: ${read.regime}${pct(read.regimeConfidence)}`, `Decision with no trade: ${read.decision}${pct(read.decisionConfidence)}`,
    `MTF alignment: ${read.mtf?.toFixed(2)}`, `Weakness: ${read.weakness}`, `${read.latencyMs} ms`,
    "Experimental local model (tev1:0.8b). Its approvals are journaled and scored; it never gates a trade.",
  ].join("\n");
  return (
    <div className={styles.tev1Pill} title={title}>
      <b>TEV1</b> {read.regime?.replace(/_/g, " ")}{pct(read.regimeConfidence)} <i>· MTF {read.mtf?.toFixed(2)} · {read.latencyMs}ms · experimental</i>
    </div>
  );
}

const PLAN_DEBOUNCE_MS = 400;

interface VerdictProps {
  plan: TradePlan;
  symbol: string;
  state: SimulationState;
  context?: MarketContext;
  isLive: boolean;
}

/** tev1's view of the plan being edited, shown as information only: it is not a gate and has no proven edge. */
export function Tev1PlanVerdict({ plan, symbol, state, context, isLive }: VerdictProps): React.JSX.Element | null {
  const [read, setRead] = useState<Tev1Read | undefined>(undefined);
  const { side, entry, stop, target } = plan;
  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => {
      const count = Math.floor(state.playhead);
      const snapshot = buildTev1Snapshot({ symbol, state, count, context, isLive }, candidateOf({ side, entry, stop, target }));
      requestTev1(snapshot, abort.signal).then(setRead).catch(() => undefined);
    }, PLAN_DEBOUNCE_MS);
    return () => { clearTimeout(timer); abort.abort(); };
    // The book and bars move every tick; the verdict is about the plan, so only plan edits re-ask.
  }, [side, entry, stop, target, symbol]);
  if (!read) return null;
  if (read.error) return <div className={styles.tev1Pill}><b>TEV1</b> offline</div>;
  return (
    <div className={styles.tev1Pill} title="Experimental local model. Information only: it never blocks or places a trade, and its approvals have not yet shown an edge.">
      <b>TEV1</b> {read.decision}{pct(read.decisionConfidence)} <i>· weakness {read.weakness?.replace(/_/g, " ").toLowerCase()} · {read.latencyMs}ms · not a gate</i>
    </div>
  );
}
