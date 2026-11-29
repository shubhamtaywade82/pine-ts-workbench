export interface UsageRecord {
  t: number;
  model: string;
  promptTokens: number;
  completionTokens: number;
  source: "auto" | "manual";
  isCloud: boolean;
}

export interface UsageSettings {
  /** Monthly credit to stay inside, in USD. */
  monthlyBudgetUsd: number;
  /** Cloud rates in USD per million tokens. Entered by the user: this app does not know any provider's pricing. */
  cloudInputUsdPerM: number;
  cloudOutputUsdPerM: number;
  allowCloud: boolean;
  /** Autonomous reads on a cloud model stop at this share of the budget; manual ones still work until it is spent. */
  autoStopPct: number;
  /** Model for autonomous reads. Empty means the server default. */
  autoModel: string;
}

export interface UsageSummary {
  monthPromptTokens: number;
  monthCompletionTokens: number;
  callsThisMonth: number;
  callsToday: number;
  spentUsd: number;
  remainingUsd: number;
  pctUsed: number;
  avgTokensPerCall: number;
  isNearLimit: boolean;
  isExhausted: boolean;
}

export const DEFAULT_USAGE_SETTINGS: UsageSettings = {
  monthlyBudgetUsd: 60, cloudInputUsdPerM: 0, cloudOutputUsdPerM: 0, allowCloud: false, autoStopPct: 90, autoModel: "",
};

export const USAGE_KEY = "smc-terminal:ai-usage:v1";
export const USAGE_SETTINGS_KEY = "smc-terminal:ai-usage-settings:v1";
const MAX_RECORDS = 2000;
const KEEP_MS = 100 * 86_400_000;
const NEAR_LIMIT_PCT = 80;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export const isCloudModel = (name: string): boolean => name.endsWith(":cloud") || name.includes("-cloud");

export const costUsd = (r: UsageRecord, s: UsageSettings): number =>
  r.isCloud ? (r.promptTokens * s.cloudInputUsdPerM + r.completionTokens * s.cloudOutputUsdPerM) / 1_000_000 : 0;

const startOfMonth = (now: number): number => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); };
const startOfDay = (now: number): number => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };

/** Usage this calendar month against the budget. Spend is an estimate from the rates in `settings`. */
export function summariseUsage(records: UsageRecord[], settings: UsageSettings, now: number): UsageSummary {
  const month = records.filter((r) => r.t >= startOfMonth(now));
  const spentUsd = month.reduce((sum, r) => sum + costUsd(r, settings), 0);
  const tokens = month.reduce((sum, r) => sum + r.promptTokens + r.completionTokens, 0);
  const pctUsed = settings.monthlyBudgetUsd > 0 ? (spentUsd / settings.monthlyBudgetUsd) * 100 : 0;
  return {
    monthPromptTokens: month.reduce((sum, r) => sum + r.promptTokens, 0),
    monthCompletionTokens: month.reduce((sum, r) => sum + r.completionTokens, 0),
    callsThisMonth: month.length,
    callsToday: records.filter((r) => r.t >= startOfDay(now)).length,
    spentUsd, remainingUsd: Math.max(0, settings.monthlyBudgetUsd - spentUsd), pctUsed,
    avgTokensPerCall: month.length ? Math.round(tokens / month.length) : 0,
    isNearLimit: pctUsed >= NEAR_LIMIT_PCT, isExhausted: pctUsed >= 100,
  };
}

/** Local models are free to run; cloud ones need credit left under the auto-stop line and rates set so spend can be seen. */
export function canAutoRun(model: string, summary: UsageSummary, settings: UsageSettings): { ok: boolean; reason?: string } {
  if (!isCloudModel(model)) return { ok: true };
  if (!settings.allowCloud) return { ok: false, reason: "Cloud models are switched off." };
  if (settings.cloudInputUsdPerM === 0 && settings.cloudOutputUsdPerM === 0) return { ok: false, reason: "Set the cloud rates first so spend can be tracked." };
  if (summary.pctUsed >= settings.autoStopPct) return { ok: false, reason: `Budget ${summary.pctUsed.toFixed(0)}% used (auto-stop at ${settings.autoStopPct}%).` };
  return { ok: true };
}

export function loadUsage(storage: StorageLike, now: number): UsageRecord[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(USAGE_KEY) ?? "[]");
    return Array.isArray(parsed) ? (parsed as UsageRecord[]).filter((r) => typeof r?.t === "number" && r.t > now - KEEP_MS) : [];
  } catch {
    return [];
  }
}

export function appendUsage(storage: StorageLike, record: UsageRecord, now: number): UsageRecord[] {
  const next = [...loadUsage(storage, now), record].slice(-MAX_RECORDS);
  try { storage.setItem(USAGE_KEY, JSON.stringify(next)); } catch { /* usage simply will not persist */ }
  return next;
}

export function loadUsageSettings(storage: StorageLike): UsageSettings {
  try {
    const saved = JSON.parse(storage.getItem(USAGE_SETTINGS_KEY) ?? "{}") as Partial<UsageSettings>;
    const merged: Record<string, unknown> = { ...DEFAULT_USAGE_SETTINGS };
    for (const [key, fallback] of Object.entries(DEFAULT_USAGE_SETTINGS)) {
      const value = (saved as Record<string, unknown>)[key];
      if (typeof value === typeof fallback && (typeof value !== "number" || (Number.isFinite(value) && value >= 0))) merged[key] = value;
    }
    return merged as unknown as UsageSettings;
  } catch {
    return DEFAULT_USAGE_SETTINGS;
  }
}

export function saveUsageSettings(storage: StorageLike, settings: UsageSettings): void {
  try { storage.setItem(USAGE_SETTINGS_KEY, JSON.stringify(settings)); } catch { /* setting simply will not persist */ }
}
