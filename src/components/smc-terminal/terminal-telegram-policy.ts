import type { Standing } from "./terminal-journal";

export interface TelegramSettings {
  enabled: boolean;
  /** Lowest standing that may send: "learning" sends everything not muted, "proven" only triggers with a measured edge. */
  minStanding: Exclude<Standing, "quiet">;
  maxPerHour: number;
  /** Local time, "HH:MM". Both empty means no quiet hours. */
  quietFrom: string;
  quietTo: string;
}

export interface DeliveryLogEntry {
  t: number;
  kind: string;
  status: "delivered" | "failed" | "skipped";
  message: string;
}

// Off until switched on: the first alerts are mostly "learning" and would be noisy.
export const DEFAULT_TELEGRAM_SETTINGS: TelegramSettings = { enabled: false, minStanding: "unproven", maxPerHour: 6, quietFrom: "", quietTo: "" };
export const TELEGRAM_SETTINGS_KEY = "smc-terminal:telegram:v1";
export const TELEGRAM_LOG_KEY = "smc-terminal:telegram-log:v1";
const MAX_LOG = 30;
const HOUR_MS = 3_600_000;
const RANK: Record<Standing, number> = { quiet: -1, learning: 0, unproven: 1, proven: 2 };

type StorageLike = Pick<Storage, "getItem" | "setItem">;

const minutesOf = (hhmm: string): number | undefined => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  return match ? Number(match[1]) * 60 + Number(match[2]) : undefined;
};

/** True inside the quiet window, which may wrap midnight (22:00 to 07:00). */
export function isQuietTime(settings: TelegramSettings, now: Date): boolean {
  const from = minutesOf(settings.quietFrom);
  const to = minutesOf(settings.quietTo);
  if (from === undefined || to === undefined || from === to) return false;
  const current = now.getHours() * 60 + now.getMinutes();
  return from < to ? current >= from && current < to : current >= from || current < to;
}

/** Whether an alert for a trigger in `standing` may be sent now, given what was already sent this hour. */
export function canSendTelegram(settings: TelegramSettings, standing: Standing, now: Date, sentAt: number[]): { ok: boolean; reason?: string } {
  if (!settings.enabled) return { ok: false, reason: "Telegram alerts are off." };
  if (RANK[standing] < RANK[settings.minStanding]) return { ok: false, reason: `Standing ${standing} is below the minimum.` };
  if (isQuietTime(settings, now)) return { ok: false, reason: "Quiet hours." };
  if (sentAt.filter((t) => now.getTime() - t < HOUR_MS).length >= settings.maxPerHour) return { ok: false, reason: "Hourly limit reached." };
  return { ok: true };
}

export function loadTelegramSettings(storage: StorageLike): TelegramSettings {
  try {
    const saved = JSON.parse(storage.getItem(TELEGRAM_SETTINGS_KEY) ?? "{}") as Record<string, unknown>;
    const merged: Record<string, unknown> = { ...DEFAULT_TELEGRAM_SETTINGS };
    for (const [key, fallback] of Object.entries(DEFAULT_TELEGRAM_SETTINGS)) {
      if (typeof saved[key] === typeof fallback) merged[key] = saved[key];
    }
    const valid = ["learning", "unproven", "proven"].includes(String(merged.minStanding));
    return { ...(merged as unknown as TelegramSettings), minStanding: valid ? (merged.minStanding as TelegramSettings["minStanding"]) : "unproven" };
  } catch {
    return DEFAULT_TELEGRAM_SETTINGS;
  }
}

export function saveTelegramSettings(storage: StorageLike, settings: TelegramSettings): void {
  try { storage.setItem(TELEGRAM_SETTINGS_KEY, JSON.stringify(settings)); } catch { /* setting simply will not persist */ }
}

export function loadDeliveryLog(storage: StorageLike): DeliveryLogEntry[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(TELEGRAM_LOG_KEY) ?? "[]");
    return Array.isArray(parsed) ? (parsed as DeliveryLogEntry[]).filter((e) => typeof e?.t === "number") : [];
  } catch {
    return [];
  }
}

export function appendDeliveryLog(storage: StorageLike, entry: DeliveryLogEntry): DeliveryLogEntry[] {
  const next = [...loadDeliveryLog(storage), entry].slice(-MAX_LOG);
  try { storage.setItem(TELEGRAM_LOG_KEY, JSON.stringify(next)); } catch { /* the log simply will not persist */ }
  return next;
}
