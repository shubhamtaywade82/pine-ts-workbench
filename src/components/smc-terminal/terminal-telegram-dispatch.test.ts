import { describe, expect, it } from "bun:test";
import { dispatchTelegramAlert, type DispatchDeps } from "./terminal-telegram-dispatch";
import { TELEGRAM_SETTINGS_KEY, loadDeliveryLog } from "./terminal-telegram-policy";
import { formatStyleAlert } from "@/lib/terminal-telegram";

const payload = formatStyleAlert({ style: "SCALP", state: "BULLISH", previous: "NONE", symbol: "SOLUSDT", price: "72.04", pair: "5m bullish · 15m bullish", timeframes: "5m bullish", signals: [] });

function deps(settings: object, credentials = { botToken: "T", chatId: "1" }) {
  const store = new Map<string, string>([[TELEGRAM_SETTINGS_KEY, JSON.stringify(settings)]]);
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  const result: DispatchDeps = {
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) },
    fetchImpl: (async (url: string, init: RequestInit) => { sent.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> }); return new Response("{}"); }) as unknown as typeof fetch,
    now: () => new Date(2026, 10, 15, 12),
    credentials: () => credentials,
  };
  return { result, sent };
}

describe("Telegram dispatch", () => {
  it("sends nothing and logs nothing while alerts are off", async () => {
    const { result, sent } = deps({ enabled: false });
    expect(await dispatchTelegramAlert(payload, "SCALP ▲", result)).toBeUndefined();
    expect(sent).toHaveLength(0);
    expect(loadDeliveryLog(result.storage)).toHaveLength(0);
  });

  it("sends once when allowed and records the delivery", async () => {
    const { result, sent } = deps({ enabled: true, maxPerHour: 6 });
    const entry = await dispatchTelegramAlert(payload, "SCALP ▲", result);
    expect(entry?.status).toBe("delivered");
    expect(sent).toHaveLength(1);
    expect(sent[0].body.entities).toBeDefined();
    expect(loadDeliveryLog(result.storage)).toHaveLength(1);
  });

  it("stops at the hourly limit using the persisted log", async () => {
    const { result, sent } = deps({ enabled: true, maxPerHour: 2 });
    for (let i = 0; i < 4; i++) await dispatchTelegramAlert(payload, "SCALP ▲", result);
    expect(sent).toHaveLength(2);
  });

  it("logs a skipped send when no bot token is configured", async () => {
    const { result, sent } = deps({ enabled: true }, { botToken: "", chatId: "" });
    expect((await dispatchTelegramAlert(payload, "SCALP ▲", result))?.status).toBe("skipped");
    expect(sent).toHaveLength(0);
  });
});
