import { sendTelegramPayload, type TelegramCredentials } from "@/lib/terminal-telegram";
import type { TelegramEntitiesPayload } from "@nemesis-oss/tg-format";
import { loadAlertSettings } from "@/lib/alert-sinks";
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

/**
 * Sends an alert if the user's Telegram settings allow it right now, and logs the outcome. Returns nothing when the
 * policy said no (that is not an event worth logging). Never throws.
 */
export async function dispatchTelegramAlert(payload: TelegramEntitiesPayload, label: string, deps: DispatchDeps): Promise<DeliveryLogEntry | undefined> {
  const settings = loadTelegramSettings(deps.storage);
  const now = deps.now();
  const sentAt = loadDeliveryLog(deps.storage).filter((e) => e.status === "delivered").map((e) => e.t);
  if (!canSendTelegram(settings, now, sentAt).ok) return undefined;
  const result = await sendTelegramPayload(deps.credentials(), payload, deps.fetchImpl);
  const entry: DeliveryLogEntry = { t: now.getTime(), kind: label, status: result.status, message: result.message };
  appendDeliveryLog(deps.storage, entry);
  return entry;
}
