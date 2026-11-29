import React from "react";
import styles from "./smc-terminal.module.css";
import type { Bias, Factor, MarketContext } from "./terminal-market-context";

const BIAS_CLASS: Record<Bias, string> = {
  BULLISH: styles.biasBull, BEARISH: styles.biasBear, RANGE: styles.biasRange, MIXED: styles.biasMixed,
};
const arrow = (score: number): string => (score >= 0.1 ? "▲" : score <= -0.1 ? "▼" : "●");
const factorClass = (f: Factor): string => (f.score >= 0.1 ? styles.up : f.score <= -0.1 ? styles.dn : styles.sigMuted);

const breakdown = (ctx: MarketContext): string =>
  [...ctx.factors.map((f) => `${f.name} ${arrow(f.score)}  ${f.note}`), ctx.location ? `Location: ${ctx.location}` : "", "Context for a decision, not a prediction."]
    .filter(Boolean).join("\n");

/** One-word read of the chart for the header, with the reasons in the tooltip. */
export function ContextBadge({ context }: { context?: MarketContext }): React.JSX.Element {
  if (!context) return <span className={`${styles.biasBadge} ${styles.biasMixed}`} title="Needs about 40 closed bars">READING…</span>;
  return (
    <span className={`${styles.biasBadge} ${BIAS_CLASS[context.bias]}`} title={breakdown(context)}>
      {context.bias} <i>{context.agree}/{context.total}</i>
    </span>
  );
}

/** The factors behind the header badge, one chip each, plus where price sits in the dealing range. */
export function ContextStrip({ context }: { context?: MarketContext }): React.JSX.Element | null {
  if (!context) return null;
  return (
    <div className={styles.ctxStrip} title={breakdown(context)}>
      {context.factors.map((f) => <span key={f.name} className={factorClass(f)}>{f.name} {arrow(f.score)}</span>)}
      {context.location && <span className={styles.ctxLocation}>{context.location}</span>}
    </div>
  );
}
