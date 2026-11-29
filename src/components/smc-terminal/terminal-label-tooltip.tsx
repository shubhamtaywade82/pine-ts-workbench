import React from "react";
import styles from "./smc-terminal.module.css";
import type { Bar, LabelHit } from "./terminal-types";
import { trackRecord, type JournalEvent } from "./terminal-journal";
import { evaluateSignals, verdictOf, type SignalStat } from "./terminal-signal-stats";

const HISTORY_HORIZON = 6;
let historyCache: { bars: Bar[]; count: number; stats: Map<string, SignalStat> } | undefined;

/** Back-test of every signal over the loaded bars, computed once per closed bar and shared by all hovers. */
function historyStats(bars: Bar[], count: number): Map<string, SignalStat> {
  if (historyCache && historyCache.bars === bars && historyCache.count === count) return historyCache.stats;
  const stats = new Map(evaluateSignals(bars, count, HISTORY_HORIZON).map((s) => [`${s.name}|${s.dir}`, s]));
  historyCache = { bars, count, stats };
  return stats;
}

interface Props {
  hover: { px: number; py: number };
  labels: LabelHit[];
  journal: JournalEvent[];
  scope: { symbol: string; tf: number };
  bars: Bar[];
  count: number;
  maxLeft: number;
}

export const findHoveredLabel = (hover: { px: number; py: number } | null, labels: LabelHit[]): LabelHit | undefined =>
  hover ? labels.find((l) => hover.px >= l.x && hover.px <= l.x + l.w && hover.py >= l.y && hover.py <= l.y + l.h) : undefined;

function recordLine(label: LabelHit, props: Props): string | undefined {
  if (!label.signal) return undefined;
  const { stat, standing } = trackRecord(props.journal, label.signal.kind, label.signal.dir, props.scope, props.bars, props.count);
  if (stat.n === 0) return "Journal: no measured outcomes yet on this symbol and timeframe.";
  return `Journal: ${stat.n} measured · ${stat.hitPct.toFixed(0)}% won vs ${stat.baselineHitPct.toFixed(0)}% base · ${stat.avgNetBps.toFixed(0)} bps after fees (${standing})`;
}

function historyLine(label: LabelHit, props: Props): string | undefined {
  if (!label.signal) return undefined;
  const stat = historyStats(props.bars, props.count).get(`${label.signal.kind}|${label.signal.dir}`);
  if (!stat || stat.n === 0) return "History: no completed trades in the loaded bars.";
  const verdict = { edge: "EDGE?", "no-edge": "no edge", "too-few": "too few" }[verdictOf(stat)];
  return `History (${props.count} bars, exit after ${HISTORY_HORIZON}): ${stat.n} trades · ${stat.hitPct.toFixed(0)}% won vs ${stat.baselineHitPct.toFixed(0)}% base · ${stat.avgNetBps.toFixed(0)} bps (${verdict})`;
}

/** Details of the chart label under the pointer, with how that signal has done in this journal. */
export function LabelTooltip(props: Props): React.JSX.Element | null {
  const label = findHoveredLabel(props.hover, props.labels);
  if (!label) return null;
  const record = recordLine(label, props);
  const history = historyLine(label, props);
  return (
    <div className={styles.tooltip} style={{ left: Math.min(props.hover.px + 14, props.maxLeft), top: Math.max(10, props.hover.py - 70) }}>
      <div style={{ fontWeight: 600, color: label.color }}>{label.title}</div>
      {label.lines.map((line) => <div key={line} style={{ color: "var(--muted)", fontSize: 9 }}>{line}</div>)}
      {history && <div style={{ color: "var(--text)", fontSize: 9, marginTop: 3 }}>{history}</div>}
      {record && <div style={{ color: "var(--text)", fontSize: 9 }}>{record}</div>}
    </div>
  );
}
