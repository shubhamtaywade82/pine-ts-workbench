import { useEffect, useState } from "react";
import type { SimulationState } from "./terminal-simulation";
import type { MarketContext } from "./terminal-market-context";
import { buildTev1Snapshot, requestTev1, type Tev1Read } from "./terminal-tev1";

interface Inputs {
  symbol: string;
  state: SimulationState;
  closedBars: number;
  context?: MarketContext;
  isLive: boolean;
}

const MIN_BARS = 40;

/**
 * Asks the local tev1 decision model for a regime read on each closed bar, for the pill. Never gates anything.
 * Per-side candidate approvals were dropped: journaled 2026-11-29/30, tev1 approved both long and short on
 * 118 of 121 bars, so its approvals carried no directional information.
 */
export function useTev1({ symbol, state, closedBars, context, isLive }: Inputs): Tev1Read | undefined {
  const [read, setRead] = useState<Tev1Read | undefined>(undefined);

  useEffect(() => setRead(undefined), [symbol]);

  useEffect(() => {
    // One-second bars would mean a model call a second on a shared local GPU/CPU.
    if (!isLive || closedBars < MIN_BARS || state.tf < 1) return undefined;
    const abort = new AbortController();
    const snapshot = buildTev1Snapshot({ symbol, state, count: closedBars, context, isLive });
    requestTev1(snapshot, abort.signal)
      .then(setRead)
      .catch((error: unknown) => {
        if (!abort.signal.aborted) setRead({ latencyMs: 0, error: error instanceof Error ? error.message : "unreachable" });
      });
    return () => abort.abort();
    // Only a newly closed bar should trigger a call; state and context change every tick.
  }, [symbol, closedBars, isLive, state.tf]);

  return read;
}
