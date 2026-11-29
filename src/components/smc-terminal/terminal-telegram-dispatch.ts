import { formatTerminalAlert, sendTelegramPayload, type TelegramCredentials, type TerminalAlert } from "@/lib/terminal-telegram";
import { loadAlertSettings } from "@/lib/alert-sinks";
import type { Standing, TrackRecord } from "./terminal-journal";
import {
  appendDeliveryLog, canSendTelegram, loadDeliveryLog, loadTelegramSettings, type DeliveryLogEntry,
} from "./terminal-telegram-policy";

export interface DispatchDeps {
  storage: Pick<Storage, "getItem" | "setItem">;
  fetchImpl: typeof fetch;
  now: () => Date;
  credentials: () => TelegramCredentials;
}

export const defaultDispatchDeps = (): DispatchDeps => ({
  storage: window.localStorage,
  fetchImpl: window.fetch.bind(window),
  now: () => new Date(),
  credentials: () => {
    const settings = loadAlertSettings();
    return { botToken: settings.telegramBotToken, chatId: settings.telegramChatId };
  },
});

/** One sentence on how a trigger has actually done, for the alert body. */
export function recordLine({ stat, standing }: TrackRecord): string {
  if (stat.n === 0) return `no resolved outcomes yet (${standing})`;
  return `${stat.n} resolved · ${stat.hitPct.toFixed(0)}% won vs ${stat.baselineHitPct.toFixed(0)}% base · ${stat.avgNetBps.toFixed(0)} bps after fees (${standing})`;
}

/**
 * Sends an alert if the user's Telegram settings allow it right now, and logs the outcome. Returns nothing when the
 * policy said no (that is not an event worth logging). Never throws.
 */
export async function dispatchTelegramAlert(alert: TerminalAlert, standing: Standing, deps: DispatchDeps): Promise<DeliveryLogEntry | undefined> {
  const settings = loadTelegramSettings(deps.storage);
  const now = deps.now();
  const sentAt = loadDeliveryLog(deps.storage).filter((e) => e.status === "delivered").map((e) => e.t);
  if (!canSendTelegram(settings, standing, now, sentAt).ok) return undefined;
  const result = await sendTelegramPayload(deps.credentials(), formatTerminalAlert(alert), deps.fetchImpl);
  const entry: DeliveryLogEntry = { t: now.getTime(), kind: `${alert.kind} ${alert.dir === 1 ? "▲" : "▼"}`, status: result.status, message: result.message };
  appendDeliveryLog(deps.storage, entry);
  return entry;
}
