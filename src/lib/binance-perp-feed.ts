import {
  closeQuietly, klineRowsToBars, parseMarketStreamMessage, releaseSocket,
  type BinanceSymbol, type ChartInterval, type FeedBar, type KlineRow, type LiveTrade, type MarketStreamCallbacks,
} from "./public-binance-feed";
import { BINANCE_FUTURES_MARKET_WS_URL, BINANCE_FUTURES_REST_URL } from "./binance-endpoints";
import { isBinanceAggTrade, isBinanceForceOrder, isBinanceMarkPrice, isDepthSnapshot } from "./binance-payloads";
import type { DepthSnapshot } from "./order-book";

/** USDⓈ-M aggregate trade: one or more fills at one price by one taker. Futures have no public per-fill stream. */
export interface BinanceAggTrade { readonly e: "aggTrade"; readonly a: number; readonly p: string; readonly q: string; readonly T: number; readonly m: boolean }

const MAX_KLINES_LIMIT = 1500;
// Binance caps futures depth snapshots at 1000 levels per side.
export const PERP_SNAPSHOT_LIMIT = 1000;

export const toPerpTrade = (raw: BinanceAggTrade): LiveTrade => ({
  id: raw.a, price: Number(raw.p), quantity: Number(raw.q), time: raw.T, aggressor: raw.m ? "sell" : "buy",
});

/** USDⓈ-M perpetual candles, oldest first; same contract as the spot `fetchHistoricalBars`. */
export const fetchPerpBars = async (symbol: BinanceSymbol, interval: ChartInterval, limit: number = 200, endTime?: number): Promise<FeedBar[]> => {
  const params = new URLSearchParams({ symbol, interval, limit: String(Math.min(limit, MAX_KLINES_LIMIT)) });
  if (endTime !== undefined) params.set("endTime", String(endTime));
  const res = await fetch(`${BINANCE_FUTURES_REST_URL}/fapi/v1/klines?${params}`);
  if (!res.ok) throw new Error(`Binance futures klines ${symbol} ${interval} failed with ${res.status}: ${await res.text()}`);
  return klineRowsToBars((await res.json()) as KlineRow[]);
};

interface PriceFilter { readonly filterType: string; readonly tickSize?: string }
let tickSizes: Promise<Map<string, number>> | undefined;

// Futures exchangeInfo cannot be filtered by symbol and is over 1 MB, so it is fetched once per page load.
async function loadTickSizes(): Promise<Map<string, number>> {
  const res = await fetch(`${BINANCE_FUTURES_REST_URL}/fapi/v1/exchangeInfo`);
  if (!res.ok) throw new Error(`Binance futures exchangeInfo failed with ${res.status}`);
  const body = (await res.json()) as { symbols?: { symbol: string; filters?: PriceFilter[] }[] };
  return new Map((body.symbols ?? []).map((s) => [s.symbol, Number(s.filters?.find((f) => f.filterType === "PRICE_FILTER")?.tickSize)]));
}

/** Price tick of a perpetual. Throws if the symbol has none (not listed as a USDⓈ-M contract). */
export const fetchPerpTickSize = async (symbol: BinanceSymbol): Promise<number> => {
  tickSizes ??= loadTickSizes().catch((error: unknown) => { tickSizes = undefined; throw error; });
  const tick = (await tickSizes).get(symbol);
  if (!(tick !== undefined && tick > 0)) throw new Error(`Binance futures has no tick size for ${symbol}`);
  return tick;
};

export const fetchPerpDepthSnapshot = async (symbol: BinanceSymbol, limit: number): Promise<DepthSnapshot> => {
  const res = await fetch(`${BINANCE_FUTURES_REST_URL}/fapi/v1/depth?symbol=${symbol}&limit=${Math.min(limit, PERP_SNAPSHOT_LIMIT)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body: unknown = await res.json();
  if (!isDepthSnapshot(body)) throw new Error(`Invalid futures depth snapshot for ${symbol}`);
  return body;
};

/** A perp stream frame: an aggregate trade, or whatever the shared spot parser understands (kline, ping). */
export const parsePerpStreamMessage = (raw: string): ReturnType<typeof parseMarketStreamMessage> => {
  try {
    const data = (JSON.parse(raw) as { data?: unknown }).data;
    if (isBinanceAggTrade(data)) return { kind: "trade", trade: toPerpTrade(data) };
  } catch {
    return null;
  }
  return parseMarketStreamMessage(raw);
};

/** One socket with `<symbol>@kline_<interval>` and `<symbol>@aggTrade`, mirroring the spot `openMarketStream`. */
export const openPerpMarketStream = (symbol: BinanceSymbol, interval: ChartInterval, callbacks: MarketStreamCallbacks): (() => void) => {
  let malformedCount = 0;
  const lower = symbol.toLowerCase();
  const socket = new WebSocket(`${BINANCE_FUTURES_MARKET_WS_URL}/stream?streams=${lower}@kline_${interval}/${lower}@aggTrade`);
  socket.onopen = callbacks.onOpen;
  socket.onclose = callbacks.onClose;
  socket.onerror = () => { if (socket.readyState === WebSocket.OPEN) closeQuietly(socket); };
  socket.onmessage = (event) => {
    const parsed = parsePerpStreamMessage(event.data as string);
    if (!parsed) { callbacks.onMalformed?.((malformedCount += 1)); return; }
    if (parsed.kind === "ping") { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ pong: parsed.pong })); return; }
    if (parsed.kind === "kline") callbacks.onKline(parsed.bar);
    else callbacks.onTrade(parsed.trade);
  };
  return () => releaseSocket(socket);
};

/** `<symbol>@markPrice@1s` frame: mark and index price, current funding rate, next funding time. */
export interface BinanceMarkPrice { readonly e: "markPriceUpdate"; readonly E: number; readonly p: string; readonly i: string; readonly r: string; readonly T: number }

export interface MarkPrice {
  mark: number;
  index: number;
  /** Funding rate for the current period, as a fraction (0.0001 = 0.01%). */
  funding: number;
  nextFundingTime: number;
  eventTime: number;
}

export const parseMarkPriceMessage = (raw: string): MarkPrice | null => {
  try {
    const data = (JSON.parse(raw) as { data?: unknown }).data;
    if (!isBinanceMarkPrice(data)) return null;
    return { mark: Number(data.p), index: Number(data.i), funding: Number(data.r), nextFundingTime: data.T, eventTime: data.E };
  } catch {
    return null;
  }
};

/** `<symbol>@forceOrder` frame: one liquidation order. Binance pushes at most the latest one per symbol per second. */
export interface BinanceForceOrder { readonly e: "forceOrder"; readonly o: { readonly S: "BUY" | "SELL"; readonly ap: string; readonly z: string; readonly T: number } }

export interface Liquidation {
  time: number;
  price: number;
  quantity: number;
  /** The position that was liquidated: a forced SELL closes a long, a forced BUY closes a short. */
  side: "long" | "short";
}

export const parseLiquidationMessage = (raw: string): Liquidation | null => {
  try {
    const data = (JSON.parse(raw) as { data?: unknown }).data;
    if (!isBinanceForceOrder(data)) return null;
    return { time: data.o.T, price: Number(data.o.ap), quantity: Number(data.o.z), side: data.o.S === "SELL" ? "long" : "short" };
  } catch {
    return null;
  }
};

export interface PerpInfoCallbacks {
  onMark: (mark: MarkPrice) => void;
  onLiquidation: (liquidation: Liquidation) => void;
  onClose: () => void;
}

/** One socket with `<symbol>@markPrice@1s` and `<symbol>@forceOrder`. Returns a function that closes it. */
export const openPerpInfoStream = (symbol: BinanceSymbol, callbacks: PerpInfoCallbacks): (() => void) => {
  const lower = symbol.toLowerCase();
  const socket = new WebSocket(`${BINANCE_FUTURES_MARKET_WS_URL}/stream?streams=${lower}@markPrice@1s/${lower}@forceOrder`);
  socket.onclose = callbacks.onClose;
  socket.onerror = () => { if (socket.readyState === WebSocket.OPEN) closeQuietly(socket); };
  socket.onmessage = (event) => {
    const raw = event.data as string;
    const ping = raw.includes('"ping"') ? parseMarketStreamMessage(raw) : null;
    if (ping?.kind === "ping") { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ pong: ping.pong })); return; }
    const mark = parseMarkPriceMessage(raw);
    if (mark) { callbacks.onMark(mark); return; }
    const liquidation = parseLiquidationMessage(raw);
    if (liquidation) callbacks.onLiquidation(liquidation);
  };
  return () => releaseSocket(socket);
};
