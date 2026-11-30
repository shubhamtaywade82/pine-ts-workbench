import React, { useEffect, useMemo, useState } from "react";
import styles from "./smc-terminal.module.css";
import type { AutoInsights } from "./use-auto-insights";
import { useAiUsage } from "./use-ai-usage";
import { learnedRecord, type JournalEvent, type Standing } from "./terminal-journal";
import type { Bar } from "./terminal-types";
import type { UsageSettings } from "./terminal-ai-usage";
import { fmtT } from "./terminal-formatters";
import { TerminalTelegramBox } from "./terminal-telegram-box";
import { TerminalWatchBox } from "./terminal-watch-box";

const STANDING_LABEL: Record<Standing, string> = { learning: "LEARNING", proven: "EDGE?", unproven: "UNPROVEN", quiet: "MUTED" };
const STANDING_CLASS: Record<Standing, string> = { learning: styles.verdictFew, proven: styles.verdictEdge, unproven: styles.verdictNone, quiet: styles.verdictFew };

interface Scope {
  symbol: string;
  tf: number;
  bars: Bar[];
  count: number;
}

function Scoreboard({ journal, scope }: { journal: JournalEvent[]; scope: Scope }): React.JSX.Element {
  const rows = useMemo(() => {
    const keys = new Map<string, { kind: string; dir: 1 | -1 }>();
    for (const e of journal) if (e.symbol === scope.symbol && e.tf === scope.tf) keys.set(`${e.kind}|${e.dir}`, { kind: e.kind, dir: e.dir });
    return [...keys.values()].map(({ kind, dir }) => learnedRecord(journal, kind, dir, scope, scope.bars, scope.count));
  }, [journal, scope]);
  if (rows.length === 0) return <div className={styles.sigIntro}>No triggers yet on this symbol and timeframe. They are logged as bars close.</div>;
  return (
    <>
      <div className={`${styles.sigRow} ${styles.sigHead}`}><span>TRIGGER</span><span>N</span><span>WIN</span><span>BASE</span><span>NET bps</span><span>STANDING</span></div>
      {rows.map(({ stat, standing, source }) => (
        <div key={`${stat.name}${stat.dir}`} className={styles.sigRow}>
          <span className={stat.dir === 1 ? styles.up : styles.dn}>{stat.name} {stat.dir === 1 ? "▲" : "▼"}</span>
          <span>{stat.n}</span><span>{stat.n ? `${stat.hitPct.toFixed(0)}%` : "–"}</span>
          <span className={styles.sigMuted}>{stat.n ? `${stat.baselineHitPct.toFixed(0)}%` : "–"}</span>
          <span className={stat.avgNetBps >= 0 ? styles.up : styles.dn}>{stat.n ? stat.avgNetBps.toFixed(0) : "–"}</span>
          <span className={`${styles.verdict} ${STANDING_CLASS[standing]}`} title={source === "history" ? "Judged on the loaded history until the journal has its own outcomes" : "Judged on this journal's live outcomes"}>{STANDING_LABEL[standing]}{source === "history" ? " · H" : ""}</span>
        </div>
      ))}
    </>
  );
}

function FeedItem({ event }: { event: JournalEvent }): React.JSX.Element {
  const outcome = event.outcomes[6];
  return (
    <details className={styles.insightItem}>
      <summary>
        <span className={styles.sigMuted}>{fmtT(event.t)}</span>
        <span className={event.dir === 1 ? styles.up : styles.dn}>{event.kind} {event.dir === 1 ? "▲" : "▼"}</span>
        <span>{event.price}</span>
        <span className={outcome === undefined ? styles.sigMuted : outcome >= 0 ? styles.up : styles.dn}>{outcome === undefined ? "pending" : `${outcome.toFixed(0)} bps`}</span>
      </summary>
      <div className={styles.aiAnswer}>{event.explanation ?? "No written read for this one (auto-read off, model busy, or budget reached)."}</div>
    </details>
  );
}

function UsageBox(): React.JSX.Element {
  const { settings, summary, updateSettings, resetUsage } = useAiUsage();
  const [models, setModels] = useState<string[]>([]);
  useEffect(() => {
    fetch(`/api/ai/explain${settings.allowCloud ? "?cloud=1" : ""}`).then((r) => r.json()).then((b: { models?: string[] }) => setModels(b.models ?? [])).catch(() => setModels([]));
  }, [settings.allowCloud]);
  const num = (key: keyof UsageSettings, label: string, step: number): React.JSX.Element => (
    <label className={styles.planField}>
      <span>{label}</span>
      <input type="number" min={0} step={step} value={settings[key] as number} onChange={(e) => updateSettings({ [key]: Math.max(0, Number(e.target.value) || 0) })} />
    </label>
  );
  const ratesUnset = settings.cloudInputUsdPerM === 0 && settings.cloudOutputUsdPerM === 0;
  return (
    <details className={styles.aiSent}>
      <summary>Token usage &amp; budget · {(summary.monthPromptTokens + summary.monthCompletionTokens).toLocaleString()} tokens this month</summary>
      <div className={styles.planOut}>
        <span>Tokens in / out</span><b>{summary.monthPromptTokens.toLocaleString()} / {summary.monthCompletionTokens.toLocaleString()}</b>
        <span>Calls</span><b>{summary.callsToday} today · {summary.callsThisMonth} this month · ~{summary.avgTokensPerCall} tokens each</b>
        <span>Est. spend</span><b>${summary.spentUsd.toFixed(2)} of ${settings.monthlyBudgetUsd} ({summary.pctUsed.toFixed(0)}%)</b>
      </div>
      {ratesUnset && <div className={styles.planProblem}>Cloud rates are 0, so spend shows $0. Enter your plan's per-million-token rates to track it. Local models always cost $0.</div>}
      <div className={styles.planGrid}>
        {num("monthlyBudgetUsd", "BUDGET $/MO", 5)}{num("cloudInputUsdPerM", "IN $/M TOK", 0.1)}{num("cloudOutputUsdPerM", "OUT $/M TOK", 0.1)}
        {num("autoStopPct", "AUTO-STOP %", 5)}
        <label className={styles.planField}><span>CLOUD MODELS</span>
          <button type="button" className={`${styles.ctl} ${settings.allowCloud ? styles.ctlOn : ""}`} onClick={() => updateSettings({ allowCloud: !settings.allowCloud })}>{settings.allowCloud ? "ALLOWED" : "OFF"}</button>
        </label>
        <button type="button" className={styles.ctl} onClick={resetUsage}>RESET USAGE</button>
      </div>
      {settings.allowCloud && <div className={styles.planProblem}>Cloud models send the chart snapshot off this machine.</div>}
      <select className={styles.sortSel} value={settings.autoModel} onChange={(e) => updateSettings({ autoModel: e.target.value })} title="Model for autonomous reads">
        <option value="">Auto reads: server default</option>
        {models.map((m) => <option key={m} value={m}>Auto reads: {m}</option>)}
      </select>
    </details>
  );
}

/** Autonomous alerts: the on/off switch, how each trigger has really performed, the latest alerts, and the token budget. */
export function TerminalInsightsPanel({ insights, scope }: { insights: AutoInsights; scope: Scope }): React.JSX.Element {
  const mine = insights.journal.filter((e) => e.symbol === scope.symbol && e.tf === scope.tf);
  return (
    <>
      <div className={styles.chips}>
        <button type="button" className={`${styles.ctl} ${insights.isAutoOn ? styles.ctlOn : ""}`} onClick={() => insights.setAuto(!insights.isAutoOn)}>
          {insights.isAutoOn ? "● AUTO READS ON" : "○ AUTO READS OFF"}
        </button>
        <button type="button" className={styles.ctl} onClick={insights.clearJournal} title="Forget every logged trigger and its measured outcome">RESET JOURNAL</button>
      </div>
      <div className={styles.sigIntro}>
        On each closed bar the terminal checks for new triggers (signals, bias flips, higher-timeframe alignment), logs them, and measures what price did 6 and 12 bars later.
        The record below is what it has learned so far. A trigger that has clearly done worse than chance is muted from alerts but stays logged.
      </div>
      <Scoreboard journal={insights.journal} scope={scope} />
      <div className={styles.sigIntro}>LATEST ALERTS</div>
      {mine.length === 0 && <div className={styles.sigIntro}>Nothing yet.</div>}
      {[...mine].reverse().slice(0, 12).map((e) => <FeedItem key={e.id} event={e} />)}
      <TerminalWatchBox watch={insights.watch} />
      <TerminalTelegramBox />
      <UsageBox />
    </>
  );
}
