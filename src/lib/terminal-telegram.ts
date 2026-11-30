import { fmt, bold, code, italic, quote, toTelegramPayload, type TelegramEntitiesPayload } from "@nemesis-oss/tg-format";
import type { AlertDeliveryResult } from "./alert-sink-transports";

/** A trading style's timeframe pair changing alignment, e.g. INTRADAY (15m + 1h) turning BEARISH or losing alignment. */
export interface StyleAlert {
  /** "SCALP", "INTRADAY" or "SWING". */
  style: string;
  /** BULLISH or BEARISH when both timeframes now agree; NONE when they stopped agreeing. */
  state: "BULLISH" | "BEARISH" | "NONE";
  previous: "BULLISH" | "BEARISH" | "NONE";
  symbol: string;
  price: string;
  /** The style's own pair, e.g. "15m bearish · 1h bearish". */
  pair: string;
  /** Every watched timeframe, e.g. "1m range · 5m bearish · 15m bearish · 1h bearish · 4h range". */
  timeframes: string;
  /** Signals fired on the pair's timeframes during the confirmation window, e.g. "BOS short (15m)". */
  signals: string[];
  /** The local model's written read, when it was ready in time. */
  read?: string;
}

// Telegram rejects messages over 4096 characters; the read is the only free-length part, so it is the part that gets cut.
const MAX_READ_CHARS = 900;
const DISCLAIMER = "Commentary on the terminal's own numbers, not advice.";

const clip = (text: string): string => (text.length > MAX_READ_CHARS ? `${text.slice(0, MAX_READ_CHARS - 1).trimEnd()}…` : text);

const ICON = { BULLISH: "🟢", BEARISH: "🔴", NONE: "⚪" } as const;
const headline = (a: StyleAlert): string =>
  a.state === "NONE" ? `${a.style} alignment ended` : `${a.style} ${a.state} ${a.state === "BULLISH" ? "▲" : "▼"}`;

/**
 * The alert as native Telegram entities. Everything interpolated is treated as literal text, so a model read full of
 * underscores, asterisks or angle brackets cannot break the message the way a hand-built Markdown string would.
 */
export function formatStyleAlert(alert: StyleAlert): TelegramEntitiesPayload {
  const head = fmt`${ICON[alert.state]} ${bold(headline(alert))} · ${code(alert.symbol)}`;
  const lines = [
    fmt`${bold("Pair")}: ${alert.pair} (was ${alert.previous === "NONE" ? "not aligned" : alert.previous.toLowerCase()})`,
    fmt`${bold("Price")}: ${code(alert.price)}`,
    fmt`${bold("All timeframes")}: ${alert.timeframes}`,
    fmt`${bold("Signals meanwhile")}: ${alert.signals.length ? alert.signals.join(", ") : "none"}`,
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
