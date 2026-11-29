import { fmt, bold, code, italic, quote, toTelegramPayload, type TelegramEntitiesPayload } from "@nemesis-oss/tg-format";
import type { AlertDeliveryResult } from "./alert-sink-transports";

export interface TerminalAlert {
  kind: string;
  dir: 1 | -1;
  symbol: string;
  timeframe: string;
  price: string;
  /** e.g. "BULLISH 3/4". */
  bias?: string;
  /** e.g. "1m range · 5m bull · 15m bull". */
  timeframes: string;
  /** How this trigger has performed so far, as one sentence. */
  record: string;
  /** Other triggers that fired on the same bar. */
  alsoFired: string[];
  /** The local model's written read, when it was ready in time. */
  read?: string;
}

// Telegram rejects messages over 4096 characters; the read is the only free-length part, so it is the part that gets cut.
const MAX_READ_CHARS = 900;
const DISCLAIMER = "Commentary on the terminal's own numbers, not advice.";

const clip = (text: string): string => (text.length > MAX_READ_CHARS ? `${text.slice(0, MAX_READ_CHARS - 1).trimEnd()}…` : text);

/**
 * The alert as native Telegram entities. Everything interpolated is treated as literal text, so a model read full of
 * underscores, asterisks or angle brackets cannot break the message the way a hand-built Markdown string would.
 */
export function formatTerminalAlert(alert: TerminalAlert): TelegramEntitiesPayload {
  const head = fmt`${alert.dir === 1 ? "🟢" : "🔴"} ${bold(`${alert.kind} ${alert.dir === 1 ? "▲" : "▼"}`)} · ${code(alert.symbol)} · ${code(alert.timeframe)}`;
  const lines = [
    fmt`${bold("Price")}: ${code(alert.price)}${alert.bias ? fmt`   ${bold("Bias")}: ${bold(alert.bias)}` : ""}`,
    fmt`${bold("Timeframes")}: ${alert.timeframes}`,
    fmt`${bold("Record")}: ${alert.record}`,
    ...(alert.alsoFired.length ? [fmt`${bold("Also on this bar")}: ${alert.alsoFired.join(", ")}`] : []),
    ...(alert.read ? [quote(clip(alert.read))] : []),
    italic(DISCLAIMER),
  ];
  return toTelegramPayload(fmt`${head}\n${lines.map((l) => fmt`${l}`).reduce((all, l) => fmt`${all}\n${l}`)}`);
}

export interface TelegramCredentials {
  botToken: string;
  chatId: string;
}

/** Sends one payload with native entities (no parse_mode). Never throws: the result says what happened. */
export async function sendTelegramPayload(
  credentials: TelegramCredentials, payload: TelegramEntitiesPayload, fetchImpl: typeof fetch = fetch,
): Promise<AlertDeliveryResult> {
  const result = (status: AlertDeliveryResult["status"], message: string): AlertDeliveryResult =>
    ({ sinkId: "telegram", sinkName: "Telegram", status, message, timestamp: new Date().toISOString() });
  if (!credentials.botToken || !credentials.chatId) return result("skipped", "Set the bot token and chat ID in Alerts settings.");
  try {
    const res = await fetchImpl(`https://api.telegram.org/bot${credentials.botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: credentials.chatId, text: payload.text, entities: payload.entities, disable_web_page_preview: true }),
    });
    return res.ok ? result("delivered", "Sent") : result("failed", `Telegram ${res.status}`);
  } catch (err) {
    return result("failed", err instanceof Error ? err.message : String(err));
  }
}
