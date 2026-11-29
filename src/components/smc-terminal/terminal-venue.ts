import { fetchHistoricalBars, fetchTickSize, openMarketStream } from "@/lib/public-binance-feed";
import { fetchPerpBars, fetchPerpTickSize, openPerpMarketStream } from "@/lib/binance-perp-feed";

export type Venue = "spot" | "perp";

/** The three calls that differ between Binance spot and USDⓈ-M perpetuals; everything downstream is shared. */
export interface VenueFeed {
  fetchBars: typeof fetchHistoricalBars;
  fetchTick: typeof fetchTickSize;
  openStream: typeof openMarketStream;
}

export const VENUE_FEEDS: Record<Venue, VenueFeed> = {
  spot: { fetchBars: fetchHistoricalBars, fetchTick: fetchTickSize, openStream: openMarketStream },
  perp: { fetchBars: fetchPerpBars, fetchTick: fetchPerpTickSize, openStream: openPerpMarketStream },
};

/** Journal and alert key: perpetuals use TradingView's ".P" suffix so spot and perp histories never mix. */
export const scopeSymbol = (symbol: string, venue: Venue): string => (venue === "perp" ? `${symbol}.P` : symbol);
