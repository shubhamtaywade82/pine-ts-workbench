import { describe, expect, it } from "bun:test";
import {
  DEFAULT_USAGE_SETTINGS, USAGE_SETTINGS_KEY, appendUsage, canAutoRun, isCloudModel, loadUsage, loadUsageSettings, summariseUsage, type UsageRecord, type UsageSettings,
} from "./terminal-ai-usage";

const NOW = new Date(2026, 10, 15, 12).getTime();
const cloud: UsageSettings = { ...DEFAULT_USAGE_SETTINGS, allowCloud: true, cloudInputUsdPerM: 2, cloudOutputUsdPerM: 8 };
const record = (over: Partial<UsageRecord> = {}): UsageRecord => ({ t: NOW, model: "m:cloud", promptTokens: 1_000_000, completionTokens: 250_000, source: "auto", isCloud: true, ...over });
const memory = () => {
  const store = new Map<string, string>();
  return { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
};

describe("AI usage and budget", () => {
  it("prices cloud tokens from the user's rates and local ones at zero", () => {
    const summary = summariseUsage([record(), record({ model: "qwen3.5:4b", isCloud: false })], cloud, NOW);
    expect(summary.spentUsd).toBeCloseTo(2 + 2);
    expect(summary.monthPromptTokens).toBe(2_000_000);
    expect(summary.callsThisMonth).toBe(2);
  });

  it("counts only this calendar month and reports the share of budget used", () => {
    const lastMonth = new Date(2026, 9, 20).getTime();
    const summary = summariseUsage([record({ t: lastMonth }), record()], { ...cloud, monthlyBudgetUsd: 8 }, NOW);
    expect(summary.callsThisMonth).toBe(1);
    expect(summary.pctUsed).toBeCloseTo(50);
    expect(summary.isNearLimit).toBe(false);
    expect(summariseUsage([record(), record()], { ...cloud, monthlyBudgetUsd: 8 }, NOW).isExhausted).toBe(true);
  });

  it("lets local models run freely and stops cloud auto-runs at the line", () => {
    const empty = summariseUsage([], cloud, NOW);
    expect(canAutoRun("qwen3.5:4b", summariseUsage([record(), record(), record()], { ...cloud, monthlyBudgetUsd: 1 }, NOW), cloud).ok).toBe(true);
    expect(canAutoRun("gemma4:cloud", empty, cloud).ok).toBe(true);
    expect(canAutoRun("gemma4:cloud", summariseUsage([record(), record()], { ...cloud, monthlyBudgetUsd: 5 }, NOW), { ...cloud, monthlyBudgetUsd: 5 }).reason).toContain("auto-stop");
    expect(canAutoRun("gemma4:cloud", empty, { ...cloud, allowCloud: false }).reason).toContain("switched off");
    expect(canAutoRun("gemma4:cloud", empty, { ...cloud, cloudInputUsdPerM: 0, cloudOutputUsdPerM: 0 }).reason).toContain("rates");
  });

  it("recognises cloud model names", () => {
    expect(isCloudModel("gemma4:cloud")).toBe(true);
    expect(isCloudModel("minimax-m3:cloud")).toBe(true);
    expect(isCloudModel("qwen3.5:4b")).toBe(false);
  });

  it("persists usage, drops very old records, and ignores corrupt settings", () => {
    const storage = memory();
    appendUsage(storage, record({ t: NOW - 200 * 86_400_000 }), NOW);
    appendUsage(storage, record(), NOW);
    expect(loadUsage(storage, NOW)).toHaveLength(1);
    storage.setItem(USAGE_SETTINGS_KEY, JSON.stringify({ monthlyBudgetUsd: -5, allowCloud: "yes", cloudInputUsdPerM: 3 }));
    const settings = loadUsageSettings(storage);
    expect(settings.monthlyBudgetUsd).toBe(60);
    expect(settings.allowCloud).toBe(false);
    expect(settings.cloudInputUsdPerM).toBe(3);
  });
});
