import React, { useEffect, useRef, useState } from "react";
import { readExplainStream } from "@/lib/ai-explain";
import styles from "./smc-terminal.module.css";
import type { SimulationState } from "./terminal-simulation";
import type { MarketContext } from "./terminal-market-context";
import { buildAiSnapshot, type AiSnapshot } from "./terminal-ai-snapshot";
import { recordExplainUsage } from "./use-ai-usage";
import { TerminalInsightsPanel } from "./terminal-insights-panel";
import type { AutoInsights } from "./use-auto-insights";
import type { MtfRow } from "./use-multi-timeframe-bias";

interface AiPanelProps {
  state: SimulationState;
  symbol: string;
  curPrice: number;
  context?: MarketContext;
  mtf: MtfRow[];
  insights: AutoInsights;
}

// Small local models drift into advice despite the prompt; flag it instead of trusting the instruction held.
const ADVISORY_WORDING = /\b(you should|i recommend|buy|sell now|favou?rs|supports? (a|the|this) (long|short|trade|buy|sell))\b/i;

type Status = "idle" | "waiting" | "streaming" | "error";

/** Explains the current chart with a local model. The facts it works from are computed here and shown before it answers. */
export function TerminalAiPanel({ state, symbol, curPrice, context, mtf, insights }: AiPanelProps): React.JSX.Element {
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState("");
  const [snapshot, setSnapshot] = useState<AiSnapshot | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    fetch("/api/ai/explain").then((r) => r.json()).then((body: { models?: string[]; defaultModel?: string; error?: string }) => {
      if (body.error) { setError(body.error); return; }
      setModels(body.models ?? []);
      setModel(body.defaultModel ?? "");
    }).catch(() => setError("Could not reach the explain service."));
    return () => abortRef.current?.abort();
  }, []);

  const explain = async (): Promise<void> => {
    const next = buildAiSnapshot({ symbol, state, price: curPrice, context, mtf });
    setSnapshot(next);
    setAnswer("");
    setError("");
    setStatus("waiting");
    abortRef.current = new AbortController();
    try {
      const response = await fetch("/api/ai/explain", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ snapshot: next, model }), signal: abortRef.current.signal,
      });
      if (!response.ok) throw new Error(((await response.json()) as { error?: string }).error ?? `Request failed (${response.status}).`);
      setStatus("streaming");
      const usage = await readExplainStream(response, (chunk) => setAnswer((prev) => prev + chunk));
      if (usage) recordExplainUsage(usage, "manual");
      setStatus("idle");
    } catch (e) {
      if (abortRef.current?.signal.aborted) { setStatus("idle"); return; }
      setError(e instanceof Error ? e.message : "Explain failed.");
      setStatus("error");
    }
  };

  const isBusy = status === "waiting" || status === "streaming";
  return (
    <div className={styles.sigPanel}>
      <TerminalInsightsPanel insights={insights} scope={{ symbol, tf: state.tf, bars: state.bars, count: Math.floor(state.playhead) }} />
      <div className={styles.sigIntro}>ASK NOW</div>
      <div className={styles.sigIntro}>
        A local model rewrites the chart's own numbers as a short read. It runs on this machine through Ollama and cannot see anything
        except the data listed under <b>Data sent</b>. Commentary only: it does not predict or advise.
      </div>
      <div className={styles.chips}>
        <select className={styles.sortSel} value={model} onChange={(e) => setModel(e.target.value)} disabled={isBusy || models.length === 0} title="Local Ollama model">
          {models.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        {isBusy
          ? <button type="button" className={styles.ctl} onClick={() => abortRef.current?.abort()}>■ STOP</button>
          : <button type="button" className={`${styles.ctl} ${styles.ctlOn}`} onClick={explain} disabled={!model}>✦ EXPLAIN THIS CHART</button>}
      </div>
      {error && <div className={styles.planProblem}>{error}</div>}
      {snapshot && (
        <div className={styles.aiFacts}>
          <div className={styles.sigIntro}>FACTS (computed, no AI)</div>
          {snapshot.facts.map((f) => <div key={f}>{f}</div>)}
        </div>
      )}
      {(answer || status === "waiting") && (
        <div className={styles.aiAnswer}>
          <div className={styles.sigIntro}>{status === "waiting" ? "THINKING… (a local model can take 5–30 s)" : "READ (model output)"}</div>
          {answer}
          {status === "idle" && ADVISORY_WORDING.test(answer) && <div className={styles.planProblem}>⚠ This model used advisory wording. Ignore it and rely on the facts above.</div>}
        </div>
      )}
      {snapshot && (
        <details className={styles.aiSent}>
          <summary>Data sent</summary>
          <pre>{JSON.stringify(snapshot, null, 1)}</pre>
        </details>
      )}
    </div>
  );
}
