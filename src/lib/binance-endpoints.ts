/**
 * Binance public market-data endpoints. Overridable so self-hosted mirrors,
 * testnets, or proxied gateways can be swapped in without code changes;
 * unset env vars keep the public mainnet hosts unchanged for end users.
 */
export const BINANCE_REST_URL = process.env.NEXT_PUBLIC_BINANCE_REST_URL ?? "https://data-api.binance.vision";

export const BINANCE_DATA_WS_URL = process.env.NEXT_PUBLIC_BINANCE_DATA_WS_URL ?? "wss://data-stream.binance.vision";

export const BINANCE_STREAM_WS_URL = process.env.NEXT_PUBLIC_BINANCE_STREAM_WS_URL ?? "wss://data-stream.binance.vision";

// USDⓈ-M futures. Market streams (kline, aggTrade, markPrice, forceOrder) live under /market and depth under /public;
// the old root paths still accept connections but deliver nothing.
export const BINANCE_FUTURES_REST_URL = process.env.NEXT_PUBLIC_BINANCE_FUTURES_REST_URL ?? "https://fapi.binance.com";

export const BINANCE_FUTURES_MARKET_WS_URL = process.env.NEXT_PUBLIC_BINANCE_FUTURES_MARKET_WS_URL ?? "wss://fstream.binance.com/market";

export const BINANCE_FUTURES_PUBLIC_WS_URL = process.env.NEXT_PUBLIC_BINANCE_FUTURES_PUBLIC_WS_URL ?? "wss://fstream.binance.com/public";
