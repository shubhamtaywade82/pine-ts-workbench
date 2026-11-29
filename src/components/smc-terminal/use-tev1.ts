import { useEffect, useRef, useState } from "react";
import type { SimulationState } from "./terminal-simulation";
import type { MarketContext } from "./terminal-market-context";
import type { DetectedTrigger } from "./terminal-triggers";
import { computeKeyLevels, suggestPlan } from "./terminal-key-levels";
import { buildTev1Snapshot, candidateOf, requestTev1, type Tev1Read } from "./terminal-tev1";

interface Inputs {
  symbol: string;
  state: SimulationState;
  closedBars: number;
  context?: MarketContext;
  isLive: boolean;
  /** Journal-only sink: the model's approvals are measured like any trigger before anything may rely on them. */
  record: (triggers: DetectedTrigger[]) => void;
}

const MIN_BARS = 40;

/**
 * Asks the local tev1 decision model for a read on each closed bar: one call without a trade for the regime pill,
 * and one each for the long and short the levels suggest, whose approvals go to the journal. Never gates anything.
 */
export function useTev1({ symbol, state, closedBars, context, isLive, record }: Inputs): Tev1Read | undefined {
  const [read, setRead] = useState<Tev1Read | undefined>(undefined);
  const latest = useRef({ state, context, record });
  // Synced in an effect, before the bar-close effect below reads it.
  useEffect(() => { latest.current = { state, context, record }; });

  useEffect(() => setRead(undefined), [symbol]);

  useEffect(() => {
    // One-second bars would mean three model calls a second on a shared local GPU/CPU.
    if (!isLive || closedBars < MIN_BARS || state.tf < 1) return undefined;
    const abort = new AbortController();
    const { state: s, context: ctx, record: sink } = latest.current;
    const input = { symbol, state: s, count: closedBars, context: ctx, isLive };
    const last = s.bars[closedBars - 1];
    void (async () => {
      try {
        setRead(await requestTev1(buildTev1Snapshot(input), abort.signal));
        const levels = computeKeyLevels(s, closedBars, last.c);
        const approvals: DetectedTrigger[] = [];
        for (const side of ["long", "short"] as const) {
          const verdict = await requestTev1(buildTev1Snapshot(input, candidateOf(suggestPlan(side, last.c, levels))), abort.signal);
          if (verdict.decision === "APPROVE") approvals.push({ kind: "TEV1 APPROVE", dir: side === "long" ? 1 : -1, t: last.t, price: last.c });
        }
        sink(approvals);
      } catch (error) {
        if (!abort.signal.aborted) setRead({ latencyMs: 0, error: error instanceof Error ? error.message : "unreachable" });
      }
    })();
    return () => abort.abort();
  }, [symbol, closedBars, isLive, state.tf]);

  return read;
}
