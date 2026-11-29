import { useCallback, useEffect, useMemo, useState } from "react";
import type { ExplainUsage } from "@/lib/ai-explain";
import {
  appendUsage, isCloudModel, loadUsage, loadUsageSettings, saveUsageSettings, summariseUsage, USAGE_KEY,
  type UsageRecord, type UsageSettings, type UsageSummary,
} from "./terminal-ai-usage";

const CHANGE_EVENT = "smc-ai-usage-changed";

/** Logs one finished call's token counts so every part of the terminal sees the same running total. */
export function recordExplainUsage(usage: ExplainUsage, source: UsageRecord["source"]): void {
  const now = Date.now();
  appendUsage(window.localStorage, { t: now, model: usage.model, promptTokens: usage.promptTokens, completionTokens: usage.completionTokens, source, isCloud: isCloudModel(usage.model) }, now);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export interface AiUsage {
  settings: UsageSettings;
  summary: UsageSummary;
  updateSettings: (patch: Partial<UsageSettings>) => void;
  resetUsage: () => void;
}

/** Token usage and budget for the AI features, kept in sync across every component that shows or records it. */
export function useAiUsage(): AiUsage {
  const [records, setRecords] = useState<UsageRecord[]>([]);
  const [settings, setSettings] = useState<UsageSettings>(() => loadUsageSettings({ getItem: () => null, setItem: () => undefined }));

  useEffect(() => {
    const refresh = (): void => { setRecords(loadUsage(window.localStorage, Date.now())); setSettings(loadUsageSettings(window.localStorage)); };
    refresh();
    window.addEventListener(CHANGE_EVENT, refresh);
    return () => window.removeEventListener(CHANGE_EVENT, refresh);
  }, []);

  const updateSettings = useCallback((patch: Partial<UsageSettings>) => {
    const next = { ...loadUsageSettings(window.localStorage), ...patch };
    saveUsageSettings(window.localStorage, next);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, []);

  const resetUsage = useCallback(() => {
    try { window.localStorage.setItem(USAGE_KEY, "[]"); } catch { /* nothing to reset */ }
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, []);

  const summary = useMemo(() => summariseUsage(records, settings, Date.now()), [records, settings]);
  return { settings, summary, updateSettings, resetUsage };
}
