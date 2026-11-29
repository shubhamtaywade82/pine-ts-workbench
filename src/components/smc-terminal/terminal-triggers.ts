import type { Bar } from "./terminal-types";
import { collectSignals } from "./terminal-signal-stats";
import type { Bias } from "./terminal-market-context";

export type TriggerKind = "ABS" | "EXH" | "CVD DIV" | "BOS" | "CHoCH" | "SWEEP" | "BIAS FLIP" | "HTF ALIGN";

export interface DetectedTrigger {
  kind: TriggerKind;
  dir: 1 | -1;
  /** Open time of the closed bar the trigger fired on. */
  t: number;
  price: number;
}

/** What detection remembers between bars; the same bar is never judged twice. */
export interface TriggerState {
  lastBarTime?: number;
  lastBias?: Bias;
  lastAlignment?: "up" | "down" | "none";
  lastFiredBar: Partial<Record<string, number>>;
}

export const EMPTY_TRIGGER_STATE: TriggerState = { lastFiredBar: {} };

// The same trigger repeating within a few bars is one episode, not new news.
const COOLDOWN_BARS = 6;

interface DetectionInput {
  bars: Bar[];
  /** Closed bars; the last one is the bar just finished. */
  count: number;
  bias?: Bias;
  alignment: "up" | "down" | "none";
}

const directionOf = (bias: Bias | undefined): 1 | -1 | undefined => (bias === "BULLISH" ? 1 : bias === "BEARISH" ? -1 : undefined);

/** Triggers that fired on the latest closed bar, and the state to carry forward. Pure: no clock, no storage. */
export function detectTriggers(previous: TriggerState, { bars, count, bias, alignment }: DetectionInput): { triggers: DetectedTrigger[]; state: TriggerState } {
  const last = bars[count - 1];
  if (!last || last.t === previous.lastBarTime) return { triggers: [], state: previous };
  const found: Omit<DetectedTrigger, "t" | "price">[] = [];
  for (const s of collectSignals(bars, count, false)) {
    if (s.idx === count - 1) found.push({ kind: s.name as TriggerKind, dir: s.dir });
  }
  const biasDir = directionOf(bias);
  if (biasDir && previous.lastBias !== undefined && previous.lastBias !== bias) found.push({ kind: "BIAS FLIP", dir: biasDir });
  if (alignment !== "none" && previous.lastAlignment !== undefined && previous.lastAlignment !== alignment) {
    found.push({ kind: "HTF ALIGN", dir: alignment === "up" ? 1 : -1 });
  }
  const lastFiredBar = { ...previous.lastFiredBar };
  const triggers: DetectedTrigger[] = [];
  for (const f of found) {
    const key = `${f.kind}|${f.dir}`;
    if (lastFiredBar[key] !== undefined && count - lastFiredBar[key]! < COOLDOWN_BARS) continue;
    lastFiredBar[key] = count;
    triggers.push({ ...f, t: last.t, price: last.c });
  }
  return { triggers, state: { lastBarTime: last.t, lastBias: bias ?? previous.lastBias, lastAlignment: alignment, lastFiredBar } };
}
