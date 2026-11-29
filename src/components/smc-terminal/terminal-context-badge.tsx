import React from "react";
import styles from "./smc-terminal.module.css";
import type { Bias, Factor, MarketContext } from "./terminal-market-context";
import type { MtfRow } from "./use-multi-timeframe-bias";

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

const BIAS_SHORT: Record<Bias, string> = { BULLISH: "BULL", BEARISH: "BEAR", RANGE: "RANGE", MIXED: "MIXED" };

/** Overall agreement across timeframes: a trade with the higher timeframes behind it is a different bet. */
export function alignmentOf(rows: MtfRow[]): { label: string; className: string } {
  const read = rows.filter((r) => r.bias);
  const bulls = read.filter((r) => r.bias === "BULLISH").length;
  const bears = read.filter((r) => r.bias === "BEARISH").length;
  const needed = Math.max(3, Math.ceil(read.length * 0.8));
  if (bulls >= needed) return { label: `ALIGNED ▲ ${bulls}/${read.length}`, className: styles.biasBull };
  if (bears >= needed) return { label: `ALIGNED ▼ ${bears}/${read.length}`, className: styles.biasBear };
  return { label: `MIXED ${bulls}▲ ${bears}▼`, className: styles.biasMixed };
}

/** Bias on each timeframe in one row, with the overall alignment; the chart's own timeframe is outlined. */
export function MtfStrip({ rows, activeInterval }: { rows: MtfRow[]; activeInterval?: string }): React.JSX.Element | null {
  if (rows.length === 0) return null;
  const alignment = alignmentOf(rows);
  return (
    <div className={styles.mtfStrip} title="Bias on each timeframe, from closed bars. Context, not a prediction.">
      {rows.map((r) => (
        <span key={r.interval} className={`${styles.mtfChip} ${r.bias ? BIAS_CLASS[r.bias] : styles.biasMixed} ${r.interval === activeInterval ? styles.mtfActive : ""}`}>
          {r.interval} <i>{r.bias ? BIAS_SHORT[r.bias] : "…"}</i>
        </span>
      ))}
      <span className={`${styles.mtfAlign} ${alignment.className}`}>{alignment.label}</span>
    </div>
  );
}
