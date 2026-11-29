import { useCallback, useEffect, useRef, useState } from "react";
import type { SimulationState } from "./terminal-simulation";
import type { MarketContext } from "./terminal-market-context";
import type { Bar } from "./terminal-types";
import type { WatchControls, WatchFeed } from "./use-timeframe-watcher";
import { INTERVAL_MS } from "@/lib/public-binance-feed";
import { stateFromBars } from "./terminal-watcher";
import type { MtfRow } from "./use-multi-timeframe-bias";
import { alignmentOf } from "./terminal-context-badge";
import { computeKeyLevels } from "./terminal-key-levels";
import { detectTriggers, EMPTY_TRIGGER_STATE, type DetectedTrigger, type TriggerState } from "./terminal-triggers";
import { addEvents, averageRange, eventId, journalFeed, loadJournal, resolveOutcomes, saveJournal, trackRecord, type JournalEvent, type TrackRecord } from "./terminal-journal";
import { buildAiSnapshot } from "./terminal-ai-snapshot";
import { DEFAULT_EXPLAIN_MODEL, readExplainStream } from "@/lib/ai-explain";
import { canAutoRun, loadUsage, loadUsageSettings, summariseUsage } from "./terminal-ai-usage";
import { recordExplainUsage } from "./use-ai-usage";
import { dispatchTelegramAlert, defaultDispatchDeps, recordLine } from "./terminal-telegram-dispatch";
import { fmtTf, fmtP, tickDecimals } from "./terminal-formatters";

const AUTO_KEY = "smc-terminal:auto-insights";
const MIN_BARS = 60;
// A local model on a laptop is slow and shared with everything else: cap how often alerts may start one.
const MAX_EXPLAINS_PER_HOUR = 8;
const HOUR_MS = 3_600_000;
const WATCH_INTERVAL_OF: Record<number, "1m" | "5m" | "15m" | "1h" | "4h"> = { 1: "1m", 5: "5m", 15: "15m", 60: "1h", 240: "4h" };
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

/** Where an alert's numbers come from: the open chart, or a watched timeframe built from closed bars. */
interface AlertSource {
  tf: number;
  bars: Bar[];
  count: number;
  state: SimulationState;
}

/** One sentence the explainer can quote: what fired and how that trigger has really done so far. */
export function describeRecord(kind: string, dir: 1 | -1, record: TrackRecord): string {
  const { stat, standing } = record;
  const side = dir === 1 ? "long" : "short";
  if (stat.n === 0) return `Trigger: ${kind} ${side} fired on the last closed bar. It has no resolved outcomes in this journal yet.`;
  return `Trigger: ${kind} ${side} fired on the last closed bar. Track record here: ${stat.n} resolved, ${stat.hitPct.toFixed(0)}% won against a ${stat.baselineHitPct.toFixed(0)}% base rate, ${stat.avgNetBps.toFixed(0)} bps average after fees (${standing}).`;
}

async function requestExplanation(snapshot: unknown, model: string, signal: AbortSignal): Promise<string | undefined> {
  const response = await fetch("/api/ai/explain", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ snapshot, model }), signal });
  if (!response.ok) return undefined;
  let text = "";
  const usage = await readExplainStream(response, (chunk) => { text += chunk; });
  if (usage) recordExplainUsage(usage, "auto");
  return text.trim() || undefined;
}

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
    if (worth.length > 0) void alertFor(worth[worth.length - 1], worth.slice(0, -1), next, { tf, bars, count: closedBars, state });
  }, [closedBars, state.bars, isLive, symbol, tf]);

  /** Gets the newest trigger a written read (if auto reads are on), then hands it to Telegram, which applies the user's own rules. */
  async function alertFor(event: JournalEvent, others: JournalEvent[], journalNow: JournalEvent[], source: AlertSource): Promise<void> {
    const reading = latest.current.isAutoOn ? explainNewest(event, source, journalNow) : Promise.resolve(undefined);
    const read = await Promise.race([reading, new Promise<undefined>((resolve) => setTimeout(resolve, READ_WAIT_MS))]);
    const record = trackRecord(journalNow, event.kind, event.dir, { symbol: latest.current.symbol, tf: source.tf }, source.bars, source.count);
    const { context: ctx, mtf: rows } = latest.current;
    await dispatchTelegramAlert({
      kind: event.kind, dir: event.dir, symbol: latest.current.symbol, timeframe: fmtTf(source.tf), price: fmtP(event.price, tickDecimals(source.state.tick)),
      bias: ctx ? `${ctx.bias} ${ctx.agree}/${ctx.total}` : undefined,
      timeframes: rows.map((r) => `${r.interval} ${r.bias?.toLowerCase() ?? "?"}`).join(" · ") || "not loaded",
      record: recordLine(record), alsoFired: others.map((o) => `${o.kind} ${o.dir === 1 ? "long" : "short"}`), read,
    }, record.standing, defaultDispatchDeps());
  }

  async function explainNewest(event: JournalEvent, source: AlertSource, journalNow: JournalEvent[]): Promise<string | undefined> {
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
      const record = trackRecord(journalNow, event.kind, event.dir, { symbol: latest.current.symbol, tf: source.tf }, source.bars, source.count);
      const snapshot = buildAiSnapshot({ symbol: latest.current.symbol, state: source.state, price: event.price, context: latest.current.context, mtf: latest.current.mtf, trigger: describeRecord(event.kind, event.dir, record) });
      const text = await requestExplanation(snapshot, model, abortRef.current.signal);
      if (text) commit(journalRef.current.map((e) => (e.id === event.id ? { ...e, explanation: text } : e)));
      return text;
    } catch {
      // Ollama off or busy: the trigger stays journaled, it just has no written read.
      return undefined;
    } finally {
      isBusyRef.current = false;
    }
  }

  const ingest = useCallback((feed: WatchFeed, tick: number): void => {
    const { next, alertable } = journalFeed(journalRef.current, feed, latest.current.symbol);
    if (next.length !== journalRef.current.length || next.some((e, i) => e !== journalRef.current[i])) commit(next);
    if (alertable.length === 0) return;
    setUnread((n) => n + alertable.length);
    const interval = WATCH_INTERVAL_OF[feed.tf];
    void alertFor(alertable[alertable.length - 1], alertable.slice(0, -1), next, {
      tf: feed.tf, bars: feed.closed, count: feed.closed.length, state: stateFromBars(feed.closed, tick, feed.tf, interval ? INTERVAL_MS[interval] : feed.tf * 60_000),
    });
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

