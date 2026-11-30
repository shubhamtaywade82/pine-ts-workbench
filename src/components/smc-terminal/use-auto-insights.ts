import { useCallback, useEffect, useRef, useState } from "react";
import type { SimulationState } from "./terminal-simulation";
import type { MarketContext } from "./terminal-market-context";
import type { Bar } from "./terminal-types";
import type { WatchControls, WatchFeed } from "./use-timeframe-watcher";
import { INTERVAL_MS } from "@/lib/public-binance-feed";
import { INTERVAL_MINUTES, stateFromBars } from "./terminal-watcher";
import type { MtfRow } from "./use-multi-timeframe-bias";
import { alignmentOf } from "./terminal-context-badge";
import { computeKeyLevels } from "./terminal-key-levels";
import { detectTriggers, EMPTY_TRIGGER_STATE, type DetectedTrigger, type TriggerState } from "./terminal-triggers";
import { addEvents, averageRange, eventId, journalFeed, loadJournal, resolveOutcomes, saveJournal, trackRecord, type JournalEvent } from "./terminal-journal";
import { buildAiSnapshot } from "./terminal-ai-snapshot";
import { DEFAULT_EXPLAIN_MODEL, readExplainStream } from "@/lib/ai-explain";
import { canAutoRun, loadUsage, loadUsageSettings, summariseUsage } from "./terminal-ai-usage";
import { recordExplainUsage } from "./use-ai-usage";
import { dispatchTelegramAlert, defaultDispatchDeps } from "./terminal-telegram-dispatch";
import { formatStyleAlert } from "@/lib/terminal-telegram";
import { EMPTY_STYLE_TRACKER, stepStyle, styleStateOf, TRADING_STYLES, type StyleState, type StyleTracker, type TradingStyle } from "./terminal-style-alerts";
import { fmtP, tickDecimals } from "./terminal-formatters";

const AUTO_KEY = "smc-terminal:auto-insights";
const MIN_BARS = 60;
// A local model on a laptop is slow and shared with everything else: cap how often alerts may start one.
const MAX_EXPLAINS_PER_HOUR = 8;
const HOUR_MS = 3_600_000;
// How long an alert waits for the model before going out without its read.
const READ_WAIT_MS = 25_000;

interface Inputs {
  symbol: string;
  tf: number;
  state: SimulationState;
  closedBars: number;
  context?: MarketContext;
  mtf: MtfRow[];
  isLive: boolean;
}

export interface AutoInsights {
  journal: JournalEvent[];
  unread: number;
  isAutoOn: boolean;
  setAuto: (on: boolean) => void;
  markRead: () => void;
  clearJournal: () => void;
  /** Takes a watched timeframe's newly closed bars: journals its triggers, resolves its outcomes and alerts. */
  ingest: (feed: WatchFeed, tick: number) => void;
  /** Journals triggers on the open chart without alerting on them: for experimental signals that must earn a record first. */
  recordSilently: (triggers: DetectedTrigger[]) => void;
  /** Set by the page, which owns the watcher: its settings and per-timeframe polling status. */
  watch?: WatchControls;
}

async function requestExplanation(snapshot: unknown, model: string, signal: AbortSignal): Promise<string | undefined> {
  const response = await fetch("/api/ai/explain", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ snapshot, model }), signal });
  if (!response.ok) return undefined;
  let text = "";
  const usage = await readExplainStream(response, (chunk) => { text += chunk; });
  if (usage) recordExplainUsage(usage, "auto");
  return text.trim() || undefined;
}

type StyleDef = (typeof TRADING_STYLES)[number];
type StyleChange = { from: StyleState; to: StyleState };
// A change is confirmed over two entry bars, so the signals listed are the ones from those bars.
const STYLE_WINDOW_BARS = 2;
const INTERVAL_OF: Record<number, string> = { 1: "1m", 5: "5m", 15: "15m", 60: "1h", 240: "4h" };
const freshTrackers = (): Record<TradingStyle, StyleTracker> => ({ SCALP: EMPTY_STYLE_TRACKER, INTRADAY: EMPTY_STYLE_TRACKER, SWING: EMPTY_STYLE_TRACKER });

/** Watches each closed bar for triggers, journals them, measures how they turned out, and asks the local model about the ones worth reading. */
export function useAutoInsights({ symbol, tf, state, closedBars, context, mtf, isLive }: Inputs): AutoInsights {
  const [journal, setJournal] = useState<JournalEvent[]>([]);
  const [unread, setUnread] = useState(0);
  const [isAutoOn, setIsAutoOn] = useState(true);
  const journalRef = useRef<JournalEvent[]>([]);
  const triggerStateRef = useRef<TriggerState>(EMPTY_TRIGGER_STATE);
  const latest = useRef({ symbol, tf, context, mtf, isAutoOn });
  const runsRef = useRef<number[]>([]);
  const isBusyRef = useRef(false);
  const abortRef = useRef(new AbortController());
  const stylesRef = useRef(freshTrackers());
  latest.current = { symbol, tf, context, mtf, isAutoOn };

  const commit = useCallback((next: JournalEvent[]) => {
    journalRef.current = next;
    setJournal(next);
    saveJournal(window.localStorage, next);
  }, []);

  useEffect(() => {
    journalRef.current = loadJournal(window.localStorage);
    setJournal(journalRef.current);
    setIsAutoOn(window.localStorage.getItem(AUTO_KEY) !== "off");
    // A fresh controller per mount: React dev mode mounts, unmounts and remounts, and an aborted one would cancel every later read.
    const abort = new AbortController();
    abortRef.current = abort;
    return () => abort.abort();
  }, []);

  // A new history (symbol, timeframe, or the first live load replacing the simulator's bars) is a new series: what the old one remembered would fire false flips.
  useEffect(() => { triggerStateRef.current = EMPTY_TRIGGER_STATE; }, [symbol, tf, isLive, state.bars]);

  useEffect(() => {
    if (!isLive || closedBars < MIN_BARS) return;
    const { bars } = state;
    const price = bars[closedBars - 1].c;
    const alignment = alignmentOf(latest.current.mtf).label;
    const detection = detectTriggers(triggerStateRef.current, {
      bars, count: closedBars, bias: latest.current.context?.bias,
      alignment: alignment.startsWith("ALIGNED ▲") ? "up" : alignment.startsWith("ALIGNED ▼") ? "down" : "none",
    });
    triggerStateRef.current = detection.state;
    const atr = computeKeyLevels(state, closedBars, price).atr;
    const fresh: JournalEvent[] = detection.triggers.map((t) => ({ ...t, id: eventId(symbol, tf, t), symbol, tf, atr, outcomes: {} }));
    const next = resolveOutcomes(addEvents(journalRef.current, fresh), bars, closedBars, { symbol, tf });
    if (fresh.length > 0 || next.some((e, i) => e !== journalRef.current[i])) commit(next);
    const worth = fresh.filter((e) => trackRecord(next, e.kind, e.dir, { symbol, tf }, bars, closedBars).standing !== "quiet");
    if (worth.length > 0) setUnread((n) => n + worth.length);
  }, [closedBars, state.bars, isLive, symbol, tf]);

  // A new symbol or venue is a new market: its first confirmed alignment is a baseline, not news.
  useEffect(() => { stylesRef.current = freshTrackers(); }, [symbol]);

  /** Sends one style's alignment change to Telegram, with the signals that fired on its pair meanwhile and, if ready in time, a model read. */
  async function alertStyle(def: StyleDef, change: StyleChange, feed: WatchFeed, journalNow: JournalEvent[], tick: number): Promise<void> {
    const sym = latest.current.symbol;
    const entryMs = INTERVAL_MS[def.entry];
    const last = feed.closed[feed.closed.length - 1];
    const pairTfs = [INTERVAL_MINUTES[def.entry], INTERVAL_MINUTES[def.context]];
    const since = last.t - (STYLE_WINDOW_BARS - 1) * entryMs;
    const signals = journalNow.filter((e) => e.symbol === sym && pairTfs.includes(e.tf) && e.t >= since)
      .map((e) => `${e.kind} ${e.dir === 1 ? "long" : "short"} (${def.entry === INTERVAL_OF[e.tf] ? def.entry : def.context})`);
    const biasOf = (i: string): string => feed.rows.find((r) => r.interval === i)?.bias?.toLowerCase() ?? "?";
    const description = `${def.style} (${def.entry} + ${def.context}) ${change.to === "NONE" ? "lost its alignment" : `turned ${change.to}`}, after being ${change.from === "NONE" ? "not aligned" : change.from}.`;
    const source = stateFromBars(feed.closed, tick, feed.tf, entryMs);
    const reading = latest.current.isAutoOn ? explain(description, source, last.c) : Promise.resolve(undefined);
    const read = await Promise.race([reading, new Promise<undefined>((resolve) => setTimeout(resolve, READ_WAIT_MS))]);
    const payload = formatStyleAlert({
      style: def.style, state: change.to, previous: change.from, symbol: sym, price: fmtP(last.c, tickDecimals(tick)),
      pair: `${def.entry} ${biasOf(def.entry)} · ${def.context} ${biasOf(def.context)}`,
      timeframes: feed.rows.map((r) => `${r.interval} ${r.bias?.toLowerCase() ?? "?"}`).join(" · "), signals, read,
    });
    await dispatchTelegramAlert(payload, `${def.style} ${change.to}`, defaultDispatchDeps());
  }

  async function explain(description: string, source: SimulationState, price: number): Promise<string | undefined> {
    const now = Date.now();
    runsRef.current = runsRef.current.filter((t) => now - t < HOUR_MS);
    if (isBusyRef.current || runsRef.current.length >= MAX_EXPLAINS_PER_HOUR || document.visibilityState !== "visible") return undefined;
    const usageSettings = loadUsageSettings(window.localStorage);
    const model = usageSettings.autoModel || DEFAULT_EXPLAIN_MODEL;
    // The budget is checked before every read, so a cloud model can never run past the line the user set.
    if (!canAutoRun(model, summariseUsage(loadUsage(window.localStorage, now), usageSettings, now), usageSettings).ok) return undefined;
    isBusyRef.current = true;
    runsRef.current.push(now);
    try {
      const snapshot = buildAiSnapshot({ symbol: latest.current.symbol, state: source, price, context: latest.current.context, mtf: latest.current.mtf, trigger: description });
      return await requestExplanation(snapshot, model, abortRef.current.signal);
    } catch {
      // Ollama off or busy: the alert goes out without a written read.
      return undefined;
    } finally {
      isBusyRef.current = false;
    }
  }

  const ingest = useCallback((feed: WatchFeed, tick: number): void => {
    const { next, alertable } = journalFeed(journalRef.current, feed, latest.current.symbol);
    if (next.length !== journalRef.current.length || next.some((e, i) => e !== journalRef.current[i])) commit(next);
    if (alertable.length > 0) setUnread((n) => n + alertable.length);
    if (!feed.isNewBar) return;
    for (const def of TRADING_STYLES.filter((d) => d.entry === feed.interval)) {
      const now = styleStateOf(feed.rows, def.entry, def.context);
      if (!now) continue;
      const { tracker, change } = stepStyle(stylesRef.current[def.style], now);
      stylesRef.current = { ...stylesRef.current, [def.style]: tracker };
      if (change) void alertStyle(def, change, feed, next, tick);
    }
  }, [commit]);

  const setAuto = useCallback((on: boolean) => {
    setIsAutoOn(on);
    try { window.localStorage.setItem(AUTO_KEY, on ? "on" : "off"); } catch { /* preference simply will not persist */ }
  }, []);

  const recordSilently = useCallback((triggers: DetectedTrigger[]): void => {
    const { symbol: s, tf: t } = latest.current;
    const atr = averageRange(state.bars.slice(0, closedBars));
    const fresh = triggers.map((x): JournalEvent => ({ ...x, id: eventId(s, t, x), symbol: s, tf: t, atr, outcomes: {} }));
    if (fresh.length) commit(addEvents(journalRef.current, fresh));
  }, [commit, state.bars, closedBars]);

  return { journal, unread, isAutoOn, setAuto, markRead: () => setUnread(0), clearJournal: () => { commit([]); setUnread(0); }, ingest, recordSilently };
}

