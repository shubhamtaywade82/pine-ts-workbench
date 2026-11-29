import type { ChartInterval } from "@/lib/public-binance-feed";
import type { Bias } from "./terminal-market-context";

/** The bias read on one timeframe, shown in the sidebar strip and quoted in alerts. */
export interface MtfRow {
  interval: ChartInterval;
  bias?: Bias;
  agree: number;
  total: number;
}
