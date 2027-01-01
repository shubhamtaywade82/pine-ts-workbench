import {
  detectLiquidityRuns, roadBook, runNetBps,
  type LiquidityRunResult, type LiquiditySetup, type Road, type RoadBook, type TradeExit,
} from "@/lib/liquidity-run";
import { SPOT_ROUND_TRIP_COST_BPS } from "./terminal-costs";
import type { SignalSample } from "./terminal-signal-stats";
import type { SimulationState } from "./terminal-simulation";
import type { Bar } from "./terminal-types";

export const LRLR_SIGNAL = "LRLR";

// Chart, panel and signal stats all ask for the same run on every render; bars that have closed do not change it.
const cache = new WeakMap<Bar[], { count: number; lastT: number; costBps: number; result: LiquidityRunResult }>();

/** The liquidity-run state machine over the first `count` closed bars. */
export function liquidityRunsFor(bars: Bar[], count: number, costBps: number = SPOT_ROUND_TRIP_COST_BPS): LiquidityRunResult {
  const lastT = bars[count - 1]?.t ?? 0;
  const hit = cache.get(bars);
  if (hit && hit.count === count && hit.lastT === lastT && hit.costBps === costBps) return hit.result;
  const result = detectLiquidityRuns(bars, count, { costBps });
  cache.set(bars, { count, lastT, costBps, result });
  return result;
}

/** One signal per triggered setup, stamped on the bar whose close is the entry. */
export const liquidityRunSignals = (bars: Bar[], count: number, costBps: number = SPOT_ROUND_TRIP_COST_BPS): SignalSample[] =>
  liquidityRunsFor(bars, count, costBps).setups
    .filter((s) => s.triggerIdx !== undefined)
    .map((s) => ({ name: LRLR_SIGNAL, dir: s.dir, idx: s.triggerIdx! }));

export interface ClosedRun extends LiquiditySetup {
  readonly end: TradeExit;
  readonly netBps: number;
  /** Net result in units of the money risked, costs included. */
  readonly r: number;
}

/** Setups that traded and have exited, scored at their own stop and target. */
export function closedRuns(setups: readonly LiquiditySetup[], costBps: number): ClosedRun[] {
  const closed: ClosedRun[] = [];
  for (const s of setups) {
    if (s.triggerIdx === undefined || s.exit === undefined) continue;
    const netBps = runNetBps(s.dir, s.entry!, s.exit, costBps);
    const risk = -runNetBps(s.dir, s.entry!, s.stop!, costBps);
    closed.push({ ...s, end: s.end as TradeExit, netBps, r: risk > 0 ? netBps / risk : 0 });
  }
  return closed;
}

/** The setup that ended most recently. The list is in break order, and an older break can end after a newer one. */
export const latestEnded = (setups: readonly LiquiditySetup[]): LiquiditySetup | undefined =>
  setups.reduce<LiquiditySetup | undefined>((last, s) => (s.endIdx !== undefined && s.endIdx >= (last?.endIdx ?? 0) ? s : last), undefined);

/** One road the checklist is about: a setup still pending or open on it, or a road only being watched. */
export interface LiquidityRunItem {
  readonly road: Road;
  readonly setup?: LiquiditySetup;
  /** Thin-liquidity check on the live book; undefined when the book does not reach the road. */
  readonly book?: RoadBook;
}

export interface LiquidityRunView {
  readonly result: LiquidityRunResult;
  /** Unfinished setups first, then watched roads; at most one per direction. */
  readonly items: readonly LiquidityRunItem[];
  /** The road below price, on the live book: feeds FlowRead's thin-depth crash accelerator. */
  readonly isDownsideThin?: boolean;
}

export function liquidityRunView(state: SimulationState, count: number, costBps: number = SPOT_ROUND_TRIP_COST_BPS): LiquidityRunView {
  const result = liquidityRunsFor(state.bars, count, costBps);
  const unfinished = result.setups.filter((s) => s.phase !== "DONE").map((setup) => ({ road: setup.road, setup }));
  const items: LiquidityRunItem[] = [...unfinished, ...result.watching.map((road) => ({ road, setup: undefined }))]
    .map((item) => ({ ...item, book: roadBook(state.book, state.tick, item.road) }));
  return { result, items, isDownsideThin: items.find((i) => i.road.dir === -1)?.book?.isThin };
}
