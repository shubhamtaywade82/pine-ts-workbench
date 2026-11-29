import type { Bar } from "./terminal-types";
import type { DetectedTrigger } from "./terminal-triggers";
import { MIN_SAMPLES, baselineReturns, netBps, summariseReturns, verdictOf, ROUND_TRIP_COST_BPS, type SignalStat } from "./terminal-signal-stats";

export const OUTCOME_HORIZONS = [6, 12] as const;
export const JOURNAL_KEY = "smc-terminal:journal:v1";
const MAX_EVENTS = 600;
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

/** Fills in every outcome whose horizon has fully closed. Returns a new array only for events that changed. */
export function resolveOutcomes(journal: JournalEvent[], bars: Bar[], count: number, costBps: number = ROUND_TRIP_COST_BPS): JournalEvent[] {
  const indexByTime = new Map(bars.slice(0, count).map((b, i) => [b.t, i]));
  return journal.map((event) => {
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
  const stat = summariseReturns(kind, dir, returns, baselineReturns(bars, count, horizon, dir, ROUND_TRIP_COST_BPS));
  return { stat, standing: standingOf(stat) };
}
