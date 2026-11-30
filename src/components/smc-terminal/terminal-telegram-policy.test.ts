import { describe, expect, it } from "bun:test";
import {
  DEFAULT_TELEGRAM_SETTINGS, TELEGRAM_SETTINGS_KEY, appendDeliveryLog, canSendTelegram, isQuietTime, loadDeliveryLog, loadTelegramSettings, type TelegramSettings,
} from "./terminal-telegram-policy";

const on: TelegramSettings = { ...DEFAULT_TELEGRAM_SETTINGS, enabled: true };
const at = (h: number, m = 0): Date => new Date(2026, 10, 15, h, m);
const memory = () => {
  const store = new Map<string, string>();
  return { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
};

describe("Telegram alert policy", () => {
  it("is off by default", () => {
    expect(canSendTelegram(DEFAULT_TELEGRAM_SETTINGS, at(12), []).ok).toBe(false);
  });

  it("respects quiet hours, including a window that crosses midnight", () => {
    const night = { ...on, quietFrom: "22:00", quietTo: "07:00" };
    expect(isQuietTime(night, at(23))).toBe(true);
    expect(isQuietTime(night, at(3))).toBe(true);
    expect(isQuietTime(night, at(12))).toBe(false);
    expect(isQuietTime({ ...on, quietFrom: "09:00", quietTo: "17:00" }, at(12))).toBe(true);
    expect(isQuietTime(on, at(3))).toBe(false);
    expect(canSendTelegram(night, at(23), []).reason).toBe("Quiet hours.");
  });

  it("caps messages per hour but forgets older ones", () => {
    const now = at(12);
    const recent = [1, 2, 3].map((m) => now.getTime() - m * 60_000);
    expect(canSendTelegram({ ...on, maxPerHour: 3 }, now, recent).reason).toBe("Hourly limit reached.");
    expect(canSendTelegram({ ...on, maxPerHour: 3 }, now, [now.getTime() - 2 * 3_600_000, ...recent.slice(0, 2)]).ok).toBe(true);
  });

  it("repairs bad stored settings and keeps a bounded delivery log", () => {
    const storage = memory();
    storage.setItem(TELEGRAM_SETTINGS_KEY, JSON.stringify({ enabled: "yes", maxPerHour: 9 }));
    const loaded = loadTelegramSettings(storage);
    expect(loaded.enabled).toBe(false);
    expect(loaded.maxPerHour).toBe(9);
    for (let i = 0; i < 40; i++) appendDeliveryLog(storage, { t: i, kind: "BOS", status: "delivered", message: "Sent" });
    expect(loadDeliveryLog(storage)).toHaveLength(30);
  });
});
