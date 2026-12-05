import { useEffect, useRef, useState } from "react";
import type { CryptoOptionsPositioning } from "@/lib/crypto-options";
import { startPolling } from "@/lib/visible-polling";

const POLL_MS = 30_000;
const MAX_POLL_MS = 120_000;

/** Polls /api/crypto/options for BTC, ETH, SOL, etc. when live mode is active. */
export function useCryptoOptions(symbol: string, isEnabled: boolean): CryptoOptionsPositioning | undefined {
  const [positioning, setPositioning] = useState<CryptoOptionsPositioning | undefined>(undefined);
  const sigRef = useRef<number>(0);

  useEffect(() => {
    setPositioning(undefined);
    sigRef.current = 0;
    if (!isEnabled) return undefined;
    return startPolling({
      baseMs: POLL_MS,
      maxMs: MAX_POLL_MS,
      run: async () => {
        const res = await fetch(`/api/crypto/options?symbol=${encodeURIComponent(symbol)}`);
        if (!res.ok) return false;
        const body = (await res.json()) as { ok?: boolean; positioning?: CryptoOptionsPositioning };
        if (!body.ok || !body.positioning) return false;
        const changed = body.positioning.updatedAt !== sigRef.current;
        sigRef.current = body.positioning.updatedAt;
        setPositioning(body.positioning);
        return changed;
      },
    });
  }, [symbol, isEnabled]);

  return positioning;
}
