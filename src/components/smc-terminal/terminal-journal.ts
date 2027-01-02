import type { Bar } from "./terminal-types";
import type { DetectedTrigger } from "./terminal-triggers";
import { historyStats } from "./terminal-focus";
import { MIN_SAMPLES, baselineReturns, netBps, summariseReturns, verdictOf, type SignalStat } from "./terminal-signal-stats";
import { costBpsForScope } from "./terminal-costs";

export const OUTCOME_HORIZONS = [6, 12] as const;
export const JOURNAL_KEY = "smc-terminal:journal:v1";
// About ten days of every watched timeframe: 600 rolled over in under two, before most triggers reached MIN_SAMPLES.
const MAX_EVENTS = 3000;
// A trigger is only muted after this many resolved outcomes: fewer than that is noise, not a verdict.
export const MIN_TO_MUTE = 30;

export interface JournalEvent extends DetectedTrigger {
  id: string;
  symbol: string;
  /** Timeframe in minutes, as used across the terminal. */
  tf: number;
  atr: number;
  /** Net return in bps per horizon, filled in once that many bars have closed after the trigger. */
  outcomes: Partial<Record<string, number>>;
  explanation?: string;
}

export type Standing = "learning" | "proven" | "unproven" | "quiet";

export interface TrackRecord {
  stat: SignalStat;
  standing: Standing;
  /** Live outcomes from this journal, or the back-test of the same signal over the loaded bars. */
  source: "journal" | "history";
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export const eventId = (symbol: string, tf: number, t: DetectedTrigger): string => `${symbol}|${tf}|${t.kind}|${t.dir}|${t.t}`;

export function loadJournal(storage: StorageLike): JournalEvent[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(JOURNAL_KEY) ?? "[]");
    return Array.isArray(parsed) ? (parsed as JournalEvent[]).filter((e) => typeof e?.id === "string" && typeof e.t === "number") : [];
  } catch {
    return [];
  }
}

export function saveJournal(storage: StorageLike, events: JournalEvent[]): void {
  try {
    storage.setItem(JOURNAL_KEY, JSON.stringify(events.slice(-MAX_EVENTS)));
  } catch {
    // Full or blocked storage: the journal still works for this session, it just will not persist.
  }
}

/** Adds events the journal has not seen, keeping the newest MAX_EVENTS. */
export function addEvents(journal: JournalEvent[], added: JournalEvent[]): JournalEvent[] {
  const seen = new Set(journal.map((e) => e.id));
  return [...journal, ...added.filter((e) => !seen.has(e.id))].slice(-MAX_EVENTS);
}

/**
 * Fills in every outcome whose horizon has fully closed, for the events of `scope` only: a 15m event and a 5m bar can share
 * a timestamp, and so can two symbols, so matching on time alone would resolve an event against the wrong series.
 */
export function resolveOutcomes(
  journal: JournalEvent[], bars: Bar[], count: number, scope: { symbol: string; tf: number }, costBps: number = costBpsForScope(scope.symbol),
): JournalEvent[] {
  const indexByTime = new Map(bars.slice(0, count).map((b, i) => [b.t, i]));
  return journal.map((event) => {
    if (event.symbol !== scope.symbol || event.tf !== scope.tf) return event;
    const idx = indexByTime.get(event.t);
    if (idx === undefined) return event;
    let outcomes = event.outcomes;
    for (const horizon of OUTCOME_HORIZONS) {
      if (outcomes[horizon] !== undefined || idx + horizon >= count) continue;
      outcomes = { ...outcomes, [horizon]: netBps(bars, idx, horizon, event.dir, costBps) };
    }
    return outcomes === event.outcomes ? event : { ...event, outcomes };
  });
}

export function standingOf(stat: SignalStat): Standing {
  const verdict = verdictOf(stat);
  if (verdict === "edge") return "proven";
  if (stat.n < MIN_SAMPLES) return "learning";
  return stat.n >= MIN_TO_MUTE && stat.avgNetBps < 0 ? "quiet" : "unproven";
}

/** How one trigger has actually done in this journal, against taking the same side on every bar of the loaded history. */
export function trackRecord(journal: JournalEvent[], kind: string, dir: 1 | -1, scope: { symbol: string; tf: number }, bars: Bar[], count: number, horizon: number = OUTCOME_HORIZONS[0]): TrackRecord {
  const returns = journal
    .filter((e) => e.kind === kind && e.dir === dir && e.symbol === scope.symbol && e.tf === scope.tf && e.outcomes[horizon] !== undefined)
    .map((e) => e.outcomes[horizon] as number);
  const stat = summariseReturns(kind, dir, returns, baselineReturns(bars, count, horizon, dir, costBpsForScope(scope.symbol)));
  return { stat, standing: standingOf(stat), source: "journal" };
}

/**
 * The journal's record once it holds enough outcomes; until then the same signal's back-test on the loaded history,
 * so a signal that has lost after fees for hundreds of bars is muted from the first session instead of after weeks.
 */
export function combinedRecord(live: TrackRecord, history: SignalStat | undefined): TrackRecord {
  if (live.stat.n >= MIN_SAMPLES || !history || history.n < MIN_SAMPLES) return live;
  return { stat: history, standing: standingOf(history), source: "history" };
}

/** What the terminal has learned about one trigger on this symbol and timeframe, from the journal or the loaded history. */
export function learnedRecord(journal: JournalEvent[], kind: string, dir: 1 | -1, scope: { symbol: string; tf: number }, bars: Bar[], count: number): TrackRecord {
  return combinedRecord(trackRecord(journal, kind, dir, scope, bars, count), historyStats(bars, count, costBpsForScope(scope.symbol)).get(`${kind}|${dir}`));
}

export interface FeedTrigger extends DetectedTrigger {
  /** Bars before the newest closed bar; above 1 means it was found while catching up. */
  barsAgo: number;
}

const ATR_BARS = 14;
export const averageRange = (bars: Bar[]): number => {
  const recent = bars.slice(-ATR_BARS);
  return recent.length ? recent.reduce((sum, b) => sum + (b.h - b.l), 0) / recent.length : 0;
};

/**
 * Takes a watched timeframe's new triggers into the journal and resolves its outcomes. `alertable` is the subset worth
 * telling the user about: fresh (a trigger found while catching up on an old bar is history, not news) and not muted.
 */
export function journalFeed(
  journal: JournalEvent[], feed: { tf: number; closed: Bar[]; triggers: FeedTrigger[] }, symbol: string,
): { next: JournalEvent[]; alertable: JournalEvent[] } {
  const scope = { symbol, tf: feed.tf };
  const atr = averageRange(feed.closed);
  const fresh = feed.triggers.map((t) => ({ event: { kind: t.kind, dir: t.dir, t: t.t, price: t.price, id: eventId(symbol, feed.tf, t), ...scope, atr, outcomes: {} } as JournalEvent, barsAgo: t.barsAgo }));
  const next = resolveOutcomes(addEvents(journal, fresh.map((f) => f.event)), feed.closed, feed.closed.length, scope);
  const alertable = fresh
    .filter((f) => f.barsAgo <= 1 && learnedRecord(next, f.event.kind, f.event.dir, scope, feed.closed, feed.closed.length).standing !== "quiet")
    .map((f) => f.event);
  return { next, alertable };
}
