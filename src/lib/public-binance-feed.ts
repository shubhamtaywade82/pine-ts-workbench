"use client";

import type { Bar } from "@nemesis-oss/pine-ts";
import { BINANCE_REST_URL, BINANCE_STREAM_WS_URL } from "./binance-endpoints";
import { isBinanceTrade } from "./binance-payloads";

/**
 * Public Binance market data — candles (REST) and real-time kline/trade stream (WS).
 * Shared exchange source prevents step-discontinuities between historical and forming bars.
 */
export interface BinanceKline {
  readonly t: number;
  readonly T: number;
  readonly o: string;
  readonly h: string;
  readonly l: string;
  readonly c: string;
  readonly v: string;
  /** Taker buy base volume; optional so recorded fixtures without it still parse. */
  readonly V?: string;
  readonly x: boolean;
}

/** Candle plus aggressive-buy volume when Binance supplies it (delta = 2·takerBuy − volume). */
export type FeedBar = Bar & { readonly takerBuyVolume?: number };

export interface BinanceKlineEvent {
  readonly e: "kline";
  readonly E: number;
  readonly s: string;
  readonly k: BinanceKline;
}

// ---------- supported symbols + intervals ----------

/** Binance spot symbol such as "BTCUSDT" (REST + WebSocket); any listed market, not a fixed few. */
export type BinanceSymbol = string;

/** Workbench intervals — the strings are valid Binance kline intervals as-is. */
export type ChartInterval = "1s" | "1m" | "3m" | "5m" | "15m" | "30m" | "1h" | "2h" | "4h" | "1d" | "1w" | "1M";

export type { SymbolOption } from "./symbol-catalog";
export { SYMBOL_CATALOG as SUPPORTED_SYMBOLS } from "./symbol-catalog";

// Longest first, so "BTCFDUSD" is read as FDUSD and not USD.
const QUOTE_ASSETS = ["FDUSD", "USDT", "USDC", "TUSD", "BUSD", "USDP", "EUR", "TRY", "BRL", "JPY", "GBP", "BTC", "ETH", "BNB"] as const;

const TIMEFRAME_INTERVAL_MAP: Record<string, ChartInterval> = {
  "1s": "1s", "1": "1m", "1m": "1m", "3": "3m", "3m": "3m", "5": "5m", "5m": "5m",
  "15": "15m", "15m": "15m", "30": "30m", "30m": "30m", "60": "1h", "1h": "1h",
  "60m": "1h", "120": "2h", "2h": "2h", "120m": "2h", "240": "4h", "4h": "4h",
  "240m": "4h", d: "1d", "1d": "1d", w: "1w", "1w": "1w", "1m-month": "1M",
};

/** Maps Pine Script timeframe strings ("15", "60", "240", "D") to Binance intervals. */
export const timeframeToChartInterval = (timeframe: string): ChartInterval | undefined =>
  TIMEFRAME_INTERVAL_MAP[timeframe.trim().toLowerCase()];

const htfBarsCache = new Map<string, { loadedAt: number; bars: Bar[] }>();
const HTF_CACHE_TTL_MS = 60_000;

/** Fetches higher-timeframe candles so indicators warm up without missing history. */
export const fetchHtfBars = async (
  timeframe: string,
  symbol: BinanceSymbol = "BTCUSDT",
): Promise<Bar[] | undefined> => {
  const interval = timeframeToChartInterval(timeframe);
  if (interval === undefined) return undefined;
  const key = `${symbol}:${interval}`;
  const cached = htfBarsCache.get(key);
  const now = Date.now();
  if (cached && now - cached.loadedAt < HTF_CACHE_TTL_MS) return cached.bars;
  try {
    const bars = await fetchHistoricalBars(symbol, interval, 1000);
    htfBarsCache.set(key, { loadedAt: now, bars });
    return bars;
  } catch {
    return cached?.bars;
  }
};

/** The asset a Binance market is priced in; USDT when the symbol ends in none of the known quotes. */
export const quoteAssetOf = (symbol: BinanceSymbol): string =>
  QUOTE_ASSETS.find((quote) => symbol.endsWith(quote) && symbol.length > quote.length) ?? "USDT";

export const SUPPORTED_INTERVALS: readonly ChartInterval[] = ["1s", "1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "1d", "1w", "1M"];

/** TradingView's toolbar labels. */
export const INTERVAL_LABELS: Record<ChartInterval, string> = {
  "1s": "1s", "1m": "1m", "3m": "3m", "5m": "5m", "15m": "15m", "30m": "30m",
  "1h": "1h", "2h": "2h", "4h": "4h", "1d": "D", "1w": "W", "1M": "M",
};

// ---------- REST: historical candles ----------

const KLINES_URL = `${BINANCE_REST_URL}/api/v3/klines`;
/** Binance's per-request cap for /klines. */
const MAX_KLINES_LIMIT = 1000;

/** Binance kline row: [openTime, open, high, low, close, volume, closeTime, ...], numbers as strings. */
export type KlineRow = [number, string, string, string, string, string, number, ...unknown[]];

/**
 * Fetches up to `limit` candles, oldest first: the latest ones, or with
 * `endTime` (ms) the ones opening at or before it (for loading older history).
 * The last candle is usually still forming, so `isClosed` reflects its close time.
 * Throws on network failure or a non-2xx response.
 */
export const fetchHistoricalBars = async (
  symbol: BinanceSymbol,
  interval: ChartInterval,
  limit: number = 200,
  endTime?: number,
): Promise<FeedBar[]> => {
  const params = new URLSearchParams({ symbol, interval, limit: String(Math.min(limit, MAX_KLINES_LIMIT)) });
  if (endTime !== undefined) params.set("endTime", String(endTime));
  const res = await fetch(`${KLINES_URL}?${params}`);
  if (!res.ok) {
    throw new Error(`Binance klines ${symbol} ${interval} failed with ${res.status}: ${await res.text()}`);
  }
  return klineRowsToBars((await res.json()) as KlineRow[]);
};

/** Spot and USDⓈ-M futures return klines in the same row layout. */
export const klineRowsToBars = (rows: KlineRow[]): FeedBar[] => {
  const now = Date.now();
  return rows.map((row) => ({
    time: row[0],
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[5]),
    isClosed: row[6] < now,
    takerBuyVolume: row[9] === undefined ? undefined : Number(row[9]),
  }));
};

interface PriceFilter { readonly filterType: string; readonly tickSize?: string }

/** Smallest price increment for `symbol` (PRICE_FILTER.tickSize). Throws if Binance omits it. */
export const fetchTickSize = async (symbol: BinanceSymbol): Promise<number> => {
  const res = await fetch(`${BINANCE_REST_URL}/api/v3/exchangeInfo?symbol=${symbol}`);
  if (!res.ok) throw new Error(`Binance exchangeInfo ${symbol} failed with ${res.status}: ${await res.text()}`);
  const body = (await res.json()) as { symbols?: { filters?: PriceFilter[] }[] };
  const tickSize = Number(body.symbols?.[0]?.filters?.find((f) => f.filterType === "PRICE_FILTER")?.tickSize);
  if (!(tickSize > 0)) throw new Error(`Binance exchangeInfo ${symbol} has no PRICE_FILTER tickSize`);
  return tickSize;
};

// ---------- WebSocket: live klines + trades ----------

/**
 * Deep history: pages backwards from now (or `endTime`) with concurrent-free
 * sequential requests until `totalBars` candles are collected or Binance runs
 * out (the pair's listing date). Binance caps each request at 1000 klines, so
 * a 5000-bar load costs 5 requests. Returns oldest-first bars like
 * {@link fetchHistoricalBars}.
 */
export const fetchDeepHistoryBars = async (
  symbol: BinanceSymbol,
  interval: ChartInterval,
  totalBars: number,
  fetchPage: typeof fetchHistoricalBars = fetchHistoricalBars,
): Promise<Bar[]> => {
  const collected: Bar[] = [];
  let endTime: number | undefined;
  while (collected.length < totalBars) {
    const remaining = totalBars - collected.length;
    const page = await fetchPage(symbol, interval, Math.min(remaining, MAX_KLINES_LIMIT), endTime);
    if (page.length === 0) break;
    // The page is oldest-first and ends at (or just before) the previous page's
    // oldest candle; prepend it and continue backwards.
    collected.unshift(...page);
    const oldest = page[0]!.time;
    if (page.length < Math.min(remaining, MAX_KLINES_LIMIT)) break; // history exhausted
    endTime = oldest - 1;
  }
  return collected;
};

/** Bar duration per interval, to know when a trade starts a new candle. */
export const INTERVAL_MS: Record<ChartInterval, number> = {
  "1s": 1_000, "1m": 60_000, "3m": 180_000, "5m": 300_000, "15m": 900_000,
  "30m": 1_800_000, "1h": 3_600_000, "2h": 7_200_000, "4h": 14_400_000,
  "1d": 86_400_000, "1w": 604_800_000,
  // ponytail: months vary in length; 31 days keeps trades in the forming bar
  // until the kline stream opens the next month's bar (within ~2 s).
  "1M": 2_678_400_000,
};

export interface LiveTrade {
  /** Binance trade id (`t`). */
  readonly id: number;
  readonly price: number;
  readonly quantity: number;
  /** Trade time, ms. */
  readonly time: number;
  /** `m === true` means the buyer was the maker, so the taker sold. */
  readonly aggressor: "buy" | "sell";
}

export interface MarketStreamCallbacks {
  /** Authoritative candle (~every 1–2s); `isClosed` is true on the bar's final event. */
  readonly onKline: (bar: FeedBar) => void;
  /** Every trade — exact tick-by-tick OHLC and volume between kline snapshots. */
  readonly onTrade: (trade: LiveTrade) => void;
  readonly onOpen: () => void;
  /** Socket closed or errored; the caller decides whether to reconnect. */
  readonly onClose: () => void;
  /** Called once per unparseable or invalid stream frame, with the running drop count. */
  readonly onMalformed?: (dropped: number) => void;
}

export interface BinanceTrade { readonly e: "trade"; readonly p: string; readonly q: string; readonly T: number; readonly t: number; readonly m: boolean }

export const toLiveTrade = (raw: BinanceTrade): LiveTrade => ({
  id: raw.t,
  price: Number(raw.p),
  quantity: Number(raw.q),
  time: raw.T,
  aggressor: raw.m ? "sell" : "buy",
});

export const closeQuietly = (socket: WebSocket): void => {
  // Sockets in CLOSING or CLOSED state can throw on close() in some browser implementations.
  try { socket.close(1000, "Normal closure"); } catch { /* socket already closing or closed */ }
};

export const releaseSocket = (socket: WebSocket): void => {
  socket.onmessage = null;
  socket.onclose = null;
  socket.onerror = null;
  if (socket.readyState === WebSocket.CONNECTING) {
    socket.onopen = () => closeQuietly(socket);
    return;
  }
  socket.onopen = null;
  if (socket.readyState === WebSocket.OPEN) closeQuietly(socket);
};

export type MarketStreamMessage =
  | { readonly kind: "kline"; readonly bar: FeedBar }
  | { readonly kind: "trade"; readonly trade: LiveTrade }
  | { readonly kind: "ping"; readonly pong: number };

export const parseMarketStreamMessage = (raw: string): MarketStreamMessage | null => {
  try {
    const obj = JSON.parse(raw) as { data?: unknown; ping?: number };
    if (typeof obj.ping === "number") return { kind: "ping", pong: obj.ping };
    const { data } = obj;
    if (typeof data === "object" && data !== null && (data as { e?: unknown }).e === "kline") {
      return { kind: "kline", bar: toBar((data as BinanceKlineEvent).k) };
    }
    if (isBinanceTrade(data)) return { kind: "trade", trade: toLiveTrade(data) };
    return null;
  } catch {
    return null;
  }
};

/** Binance mainnet combined-stream endpoint (public, no key). */
const COMBINED_STREAM_URL = `${BINANCE_STREAM_WS_URL}/stream`;

const toBar = (k: BinanceKline): FeedBar => ({
  time: k.t,
  open: Number(k.o),
  high: Number(k.h),
  low: Number(k.l),
  close: Number(k.c),
  volume: Number(k.v),
  isClosed: k.x,
  takerBuyVolume: k.V === undefined ? undefined : Number(k.V),
});

/**
 * Opens one socket carrying `<symbol>@kline_<interval>` and `<symbol>@trade`.
 * Raw trades carry every price, matching Binance's chart between kline snapshots.
 */
export const openMarketStream = (
  symbol: BinanceSymbol,
  interval: ChartInterval,
  callbacks: MarketStreamCallbacks,
): (() => void) => {
  let malformedCount = 0;
  const lower = symbol.toLowerCase();
  const socket = new WebSocket(`${COMBINED_STREAM_URL}?streams=${lower}@kline_${interval}/${lower}@trade`);
  socket.onopen = callbacks.onOpen;
  socket.onclose = callbacks.onClose;
  socket.onerror = () => { if (socket.readyState === WebSocket.OPEN) closeQuietly(socket); };
  socket.onmessage = (event) => {
    const parsed = parseMarketStreamMessage(event.data as string);
    if (!parsed) {
      callbacks.onMalformed?.((malformedCount += 1));
      return;
    }
    if (parsed.kind === "ping") {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ pong: parsed.pong }));
      return;
    }
    if (parsed.kind === "kline") callbacks.onKline(parsed.bar);
    else callbacks.onTrade(parsed.trade);
  };
  return () => releaseSocket(socket);
};
