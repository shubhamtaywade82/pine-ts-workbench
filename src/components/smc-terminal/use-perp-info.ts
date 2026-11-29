import { useEffect, useState } from "react";
import { openPerpInfoStream, type Liquidation, type MarkPrice } from "@/lib/binance-perp-feed";

const RECONNECT_MS = 3_000;
const MAX_LIQUIDATIONS = 300;

export interface PerpInfo {
  mark?: MarkPrice;
  /** Liquidations seen since the stream opened, oldest first. A sample: Binance sends at most one per symbol per second. */
  liquidations: Liquidation[];
}

const EMPTY: PerpInfo = { liquidations: [] };

/** Live mark price, index, funding and liquidations for a perpetual; empty for spot. Reconnects if the socket drops. */
export function usePerpInfo(symbol: string, isEnabled: boolean): PerpInfo {
  const [info, setInfo] = useState<PerpInfo>(EMPTY);
  useEffect(() => {
    setInfo(EMPTY);
    if (!isEnabled) return undefined;
    let isDisposed = false;
    let close: (() => void) | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = (): void => {
      close = openPerpInfoStream(symbol, {
        onMark: (mark) => { if (!isDisposed) setInfo((prev) => ({ ...prev, mark })); },
        onLiquidation: (l) => { if (!isDisposed) setInfo((prev) => ({ ...prev, liquidations: [...prev.liquidations, l].slice(-MAX_LIQUIDATIONS) })); },
        onClose: () => { if (!isDisposed) retry = setTimeout(connect, RECONNECT_MS); },
      });
    };
    connect();
    return () => { isDisposed = true; clearTimeout(retry); close?.(); };
  }, [symbol, isEnabled]);
  return info;
}
