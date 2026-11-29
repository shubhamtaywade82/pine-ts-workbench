import { useEffect, useState } from "react";
import { openMarkPriceStream, type MarkPrice } from "@/lib/binance-perp-feed";

const RECONNECT_MS = 3_000;

/** Live mark price, index and funding for a perpetual; undefined for spot or until the first frame arrives. */
export function useMarkPrice(symbol: string, isEnabled: boolean): MarkPrice | undefined {
  const [mark, setMark] = useState<MarkPrice | undefined>(undefined);
  useEffect(() => {
    setMark(undefined);
    if (!isEnabled) return undefined;
    let isDisposed = false;
    let close: (() => void) | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = (): void => {
      close = openMarkPriceStream(symbol, (m) => { if (!isDisposed) setMark(m); }, () => {
        if (!isDisposed) retry = setTimeout(connect, RECONNECT_MS);
      });
    };
    connect();
    return () => { isDisposed = true; clearTimeout(retry); close?.(); };
  }, [symbol, isEnabled]);
  return mark;
}
