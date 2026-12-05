"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Bar } from "@nemesis-oss/pine-ts";
import { BINANCE_FUTURES_REST_URL } from "@/lib/binance-endpoints";
import { fetchPerpStats, type StatsPeriod } from "@/lib/binance-perp-stats";
import { positioningRead, type PositioningRead } from "@/components/smc-terminal/terminal-positioning";
import { startPolling } from "@/lib/visible-polling";
import type { CryptoOptionsPositioning } from "@/lib/crypto-options";
import { evaluateFlowRead, type FlowReadSnapshot } from "@/lib/flowread-engine";
import { flowReadChartDrawings } from "@/lib/flowread-chart-levels";
import type { ChartDrawing } from "@/components/chart/script-drawings-primitive";
import type { ChartInterval } from "@/lib/public-binance-feed";
import type { SymbolOption } from "@/lib/symbol-catalog";
import type { TradingSettings } from "@/lib/trading-settings";

const OPTIONS_POLL_MS = 30_000;
const OPTIONS_MAX_MS = 120_000;
const STATS_PERIODS: Readonly<Partial<Record<ChartInterval, StatsPeriod>>> = {
  "5m": "5m", "15m": "15m", "30m": "30m", "1h": "1h", "2h": "2h", "4h": "4h", "1d": "1d",
};

interface PerpMeta {
  readonly funding?: number;
  readonly basisBps?: number;
  readonly positioning?: PositioningRead;
}

async function fetchFundingAndBasis(symbol: string): Promise<{ funding?: number; basisBps?: number }> {
  try {
    const res = await fetch(`${BINANCE_FUTURES_REST_URL}/fapi/v1/premiumIndex?symbol=${symbol}`);
    if (!res.ok) return {};
    const body = (await res.json()) as { lastFundingRate?: string; markPrice?: string; indexPrice?: string };
    const funding = Number(body.lastFundingRate);
    const mark = Number(body.markPrice);
    const index = Number(body.indexPrice);
    const basisBps = Number.isFinite(mark) && Number.isFinite(index) && index > 0 ? ((mark - index) / index) * 10_000 : undefined;
    return { funding: Number.isFinite(funding) ? funding : undefined, basisBps };
  } catch {
    return {};
  }
}

export interface FlowReadDashboard {
  readonly snapshot: FlowReadSnapshot | undefined;
  readonly drawings: readonly ChartDrawing[];
  readonly isCrypto: boolean;
}

/** Computes FlowRead order flow, Volume Profile, perp positioning, and crypto options overlay for a ChartCell. */
export function useFlowRead(
  symbol: SymbolOption,
  bars: readonly Bar[],
  interval: ChartInterval,
  intervalMs: number,
  flowReadSettings: TradingSettings["flowRead"],
): FlowReadDashboard {
  const isCrypto = symbol.provider === "binance" || symbol.provider === "coindcx";
  const isEnabled = isCrypto && flowReadSettings.enabled;
  const binanceSym = symbol.binanceSymbol;
  const [options, setOptions] = useState<CryptoOptionsPositioning | undefined>(undefined);
  const [perpMeta, setPerpMeta] = useState<PerpMeta>({});
  const keyRef = useRef<string>("");

  useEffect(() => {
    setOptions(undefined);
    setPerpMeta({});
    keyRef.current = "";
    if (!isEnabled) return undefined;
    const period = STATS_PERIODS[interval] ?? "5m";
    return startPolling({
      baseMs: OPTIONS_POLL_MS,
      maxMs: OPTIONS_MAX_MS,
      run: async () => {
        const [optRes, stats, prem] = await Promise.all([
          fetch(`/api/crypto/options?symbol=${encodeURIComponent(binanceSym)}`).then((r) => r.json()).catch(() => null) as Promise<{ ok?: boolean; positioning?: CryptoOptionsPositioning } | null>,
          fetchPerpStats(binanceSym, period, 30).catch(() => []),
          fetchFundingAndBasis(binanceSym),
        ]);
        const pos = positioningRead(stats, period);
        const nextOpt = optRes?.ok ? optRes.positioning : undefined;
        const sig = `${nextOpt?.updatedAt ?? 0}:${pos?.oi ?? 0}:${prem.funding ?? 0}`;
        const changed = sig !== keyRef.current;
        keyRef.current = sig;
        if (nextOpt) setOptions(nextOpt);
        setPerpMeta({ funding: prem.funding, basisBps: prem.basisBps, positioning: pos });
        return changed;
      },
    });
  }, [binanceSym, interval, isEnabled]);

  const snapshot = useMemo(() => {
    if (!isEnabled || bars.length === 0) return undefined;
    return evaluateFlowRead({
      bars,
      price: bars[bars.length - 1]?.close,
      funding: perpMeta.funding,
      basisBps: perpMeta.basisBps,
      oiQuadrant: perpMeta.positioning?.quadrant,
      oiChangePct: perpMeta.positioning?.oiChangePct,
      options,
    });
  }, [isEnabled, bars, perpMeta, options]);

  const drawings = useMemo(
    () => (isEnabled ? flowReadChartDrawings(snapshot, bars, intervalMs, flowReadSettings) : []),
    [isEnabled, snapshot, bars, intervalMs, flowReadSettings],
  );

  return { snapshot, drawings, isCrypto };
}
