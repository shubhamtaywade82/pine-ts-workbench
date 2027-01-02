import { evaluateFlowRead, type FlowReadSnapshot } from "@/lib/flowread-engine";
import { bookBalance } from "./terminal-market-context";
import type { SimulationState } from "./terminal-simulation";
import type { SignalSample } from "./terminal-signal-stats";
import { liquidityRunView } from "./terminal-liquidity-run";
import type { Bar } from "./terminal-types";

const SIGNAL_MIN_BARS = 30;
const SIGNAL_STEP_BARS = 3;
const SIGNAL_WINDOW_BARS = 240;

/** Evaluates the shared FlowRead engine on SMC Terminal's confirmed bars and live perp/options context. */
export function evaluateTerminalFlowRead(
  state: SimulationState,
  count: number,
  price: number,
  bookImbalance?: number,
): FlowReadSnapshot | undefined {
  if (count <= 0 || state.bars.length === 0) return undefined;
  const { bids, asks } = bookBalance(state.book, state.tick, price);
  const tilt = bookImbalance ?? (bids + asks > 0 ? (bids - asks) / (bids + asks) : undefined);
  return evaluateFlowRead({
    bars: state.bars.slice(0, count),
    price,
    funding: state.perp?.funding,
    basisBps: state.perp?.basisBps,
    oiQuadrant: state.perp?.positioning?.quadrant,
    oiChangePct: state.perp?.positioning?.oiChangePct,
    bookImbalance: tilt,
    thinBookDepth: liquidityRunView(state, count, state.costBps).isDownsideThin,
    options: state.options,
    activeSide: state.plan?.side,
  });
}

/** Concise numeric facts for the local AI explain model, strictly computed from FlowReadSnapshot. */
export function flowReadAiFacts(snapshot: FlowReadSnapshot | undefined): string[] {
  if (!snapshot) return [];
  const facts: string[] = [];
  const vp = snapshot.sessionVp ?? snapshot.rollingVp;
  if (vp) {
    facts.push(`Volume Profile (${snapshot.sessionVp ? "session" : "rolling"}): POC ${vp.poc.toFixed(2)}, VAH ${vp.vah.toFixed(2)}, VAL ${vp.val.toFixed(2)}${vp.lvns.length ? `, LVNs ${vp.lvns.slice(0, 3).map((x) => x.toFixed(2)).join(", ")}` : ""}.`);
  }
  const opt = snapshot.options;
  if (opt?.optionsAvailable) {
    facts.push(`Options GEX (${opt.methodology}): ${opt.regime}, net GEX $${opt.netGexUsd.toFixed(0)}, net DEX $${opt.netDexUsd.toFixed(0)}${opt.gammaFlip ? `, gamma flip ${opt.gammaFlip.toFixed(2)}` : ""}.`);
  } else {
    facts.push("Options positioning: unavailable for this contract (futures-only baseline).");
  }
  facts.push(`FlowRead 3-Step: Context ${snapshot.context.bias}, Location ${snapshot.location.zone}, Confirmation ${snapshot.confirmation.signal} (${snapshot.confirmation.matrixRule}).`);
  facts.push(`Crash Risk: ${snapshot.crashRisk.score}/${snapshot.crashRisk.maxScore} (${snapshot.crashRisk.level}).`);
  return facts;
}

/** Non-repainting FlowRead confirmation signals sampled across historical bars for SignalStats. */
export function flowReadSignals(bars: Bar[], count: number): SignalSample[] {
  const samples: SignalSample[] = [];
  const n = Math.min(count, bars.length);
  for (let end = SIGNAL_MIN_BARS; end <= n; end += SIGNAL_STEP_BARS) {
    const window = bars.slice(Math.max(0, end - SIGNAL_WINDOW_BARS), end);
    const snap = evaluateFlowRead({ bars: window, price: window[window.length - 1]?.c });
    if (snap.confirmation.signal === "LONG_TRIGGER") {
      samples.push({ name: "FLOWREAD", dir: 1, idx: end - 1 });
    } else if (snap.confirmation.signal === "SHORT_TRIGGER") {
      samples.push({ name: "FLOWREAD", dir: -1, idx: end - 1 });
    }
  }
  return samples;
}
