import React, { useEffect, useState } from "react";
import styles from "./smc-terminal.module.css";
import { formatStyleAlert, sendTelegramPayload, type StyleAlert } from "@/lib/terminal-telegram";
import { appendDeliveryLog, loadDeliveryLog, loadTelegramSettings, saveTelegramSettings, type TelegramSettings } from "./terminal-telegram-policy";
import { defaultDispatchDeps } from "./terminal-telegram-dispatch";
import { fmtT } from "./terminal-formatters";

const SAMPLE: StyleAlert = {
  style: "TEST", state: "BULLISH", previous: "NONE", symbol: "SOLUSDT", price: "72.04", pair: "this is a test message from the terminal",
  timeframes: "1m range · 5m bullish · 15m bullish", signals: [],
};

/** Telegram delivery controls. Credentials live in the workbench's Alerts settings; nothing is sent until this is switched on. */
export function TerminalTelegramBox(): React.JSX.Element {
  const [settings, setSettings] = useState<TelegramSettings>(() => loadTelegramSettings({ getItem: () => null, setItem: () => undefined }));
  const [log, setLog] = useState(() => loadDeliveryLog({ getItem: () => null, setItem: () => undefined }));
  useEffect(() => {
    setSettings(loadTelegramSettings(window.localStorage));
    setLog(loadDeliveryLog(window.localStorage));
  }, []);
  const update = (patch: Partial<TelegramSettings>): void => {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveTelegramSettings(window.localStorage, next);
  };
  const sendTest = async (): Promise<void> => {
    const deps = defaultDispatchDeps();
    const result = await sendTelegramPayload(deps.credentials(), formatStyleAlert(SAMPLE), deps.fetchImpl);
    setLog(appendDeliveryLog(window.localStorage, { t: Date.now(), kind: "TEST", status: result.status, message: result.message }));
  };

  return (
    <details className={styles.aiSent}>
      <summary>Telegram alerts · {settings.enabled ? "ON" : "off"}</summary>
      <div className={styles.chips}>
        <button type="button" className={`${styles.ctl} ${settings.enabled ? styles.ctlOn : ""}`} onClick={() => update({ enabled: !settings.enabled })}>
          {settings.enabled ? "● SENDING" : "○ OFF"}
        </button>
        <button type="button" className={styles.ctl} onClick={sendTest}>SEND TEST</button>
      </div>
      <div className={styles.sigIntro}>
        Bot token and chat ID are set in the Alerts settings dialog. One alert per trading style (SCALP 5m+15m, INTRADAY 15m+1h, SWING 1h+4h) when its two timeframes start or stop agreeing, with the signals meanwhile and the model's read. Alerts are
        commentary on the terminal's numbers, never an instruction to trade. <b>SEND TEST</b> sends one real message to your chat.
      </div>
      <div className={styles.planGrid}>
        <label className={styles.planField}><span>MAX / HOUR</span>
          <input type="number" min={1} max={60} value={settings.maxPerHour} onChange={(e) => update({ maxPerHour: Math.max(1, Number(e.target.value) || 1) })} /></label>
        <label className={styles.planField}><span>QUIET FROM</span>
          <input type="time" value={settings.quietFrom} onChange={(e) => update({ quietFrom: e.target.value })} /></label>
        <label className={styles.planField}><span>QUIET TO</span>
          <input type="time" value={settings.quietTo} onChange={(e) => update({ quietTo: e.target.value })} /></label>
      </div>
      {log.slice(-5).reverse().map((e) => (
        <div key={e.t} className={styles.sigRow}><span className={styles.sigMuted}>{fmtT(e.t)}</span><span>{e.kind}</span><span>{e.status}</span><span>{e.message}</span></div>
      ))}
    </details>
  );
}
