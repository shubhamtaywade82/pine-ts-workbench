import React from "react";
import styles from "./smc-terminal.module.css";
import type { ChartInterval } from "@/lib/public-binance-feed";
import type { WatchControls } from "./use-timeframe-watcher";
import { WATCH_INTERVALS } from "./terminal-watcher";
import { fmtTs } from "./terminal-formatters";

/** Which timeframes are watched for alerts, and whether each one's polling is healthy. */
export function TerminalWatchBox({ watch }: { watch?: WatchControls }): React.JSX.Element | null {
  if (!watch) return null;
  const { settings, update, status } = watch;
  const toggle = (interval: ChartInterval): void => update({
    alertIntervals: settings.alertIntervals.includes(interval) ? settings.alertIntervals.filter((i) => i !== interval) : [...settings.alertIntervals, interval],
  });
  return (
    <details className={styles.aiSent}>
      <summary>Multi-timeframe watch · {settings.enabled ? settings.alertIntervals.join(" ") || "no timeframes" : "off"}</summary>
      <div className={styles.sigIntro}>
        Checks each chosen timeframe just after its bars close and journals, measures and alerts on its triggers, even while you
        look at another timeframe. The chart's own timeframe is covered by the live feed. Needs this page open.
      </div>
      <div className={styles.chips}>
        <button type="button" className={`${styles.ctl} ${settings.enabled ? styles.ctlOn : ""}`} onClick={() => update({ enabled: !settings.enabled })}>
          {settings.enabled ? "● WATCHING" : "○ OFF"}
        </button>
        {WATCH_INTERVALS.map((i) => (
          <button key={i} type="button" className={`${styles.chipBtn} ${settings.alertIntervals.includes(i) ? styles.chipBtnOn : ""}`} onClick={() => toggle(i)}>{i}</button>
        ))}
      </div>
      {WATCH_INTERVALS.map((i) => {
        const s = status[i];
        return (
          <div key={i} className={styles.watchRow}>
            <span>{i}</span>
            <span className={styles.sigMuted}>{s ? `next ${fmtTs(s.nextAt)}` : "waiting"}</span>
            <span className={s?.error ? styles.dn : s && s.failures > 0 ? styles.sigMuted : styles.up}>{s?.error ?? (s && s.failures > 0 ? "retrying" : s ? "ok" : "–")}</span>
          </div>
        );
      })}
    </details>
  );
}
