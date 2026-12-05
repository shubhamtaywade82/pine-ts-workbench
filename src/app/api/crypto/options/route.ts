import { NextRequest, NextResponse } from "next/server";
import {
  computeCryptoOptionsPositioning,
  unavailableOptionsPositioning,
  type CryptoOptionsPositioning,
  type OptionContractInput,
  type VolTrend,
} from "@/lib/crypto-options";
import { BINANCE_FUTURES_REST_URL } from "@/lib/binance-endpoints";

export const dynamic = "force-dynamic";

const EAPI_BASE = "https://eapi.binance.com/eapi/v1";
const DERIBIT_BASE = "https://www.deribit.com/api/v2/public";
const CACHE_TTL_MS = 30_000;
const EXCHANGE_INFO_TTL_MS = 300_000;
const MAX_EXPIRIES = 3;
const SUPPORTED_UNDERLYINGS: ReadonlySet<string> = new Set(["BTC", "ETH", "SOL", "BNB", "XRP", "DOGE"]);
const DVOL_ASSETS: ReadonlySet<string> = new Set(["BTC", "ETH"]);

interface ExchangeSymbol {
  readonly symbol: string;
  readonly underlying: string;
  readonly side: "CALL" | "PUT";
  readonly strikePrice: string;
  readonly expiryDate: number;
  readonly status: string;
}

interface MarkEntry {
  readonly symbol: string;
  readonly markIV: string;
  readonly delta: string;
  readonly gamma: string;
}

interface OiEntry {
  readonly symbol: string;
  readonly sumOpenInterest: string;
}

const cache = new Map<string, { at: number; data: CryptoOptionsPositioning }>();
let exchangeInfoCache: { at: number; symbols: ExchangeSymbol[] } | undefined;

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

function underlyingAssetOf(symbol: string): string {
  return symbol.toUpperCase().replace(/(USDT|USDC|FDUSD|BUSD|PERP|\.P)$/i, "");
}

async function getOptionSymbols(underlyingPair: string): Promise<ExchangeSymbol[]> {
  const now = Date.now();
  if (!exchangeInfoCache || now - exchangeInfoCache.at > EXCHANGE_INFO_TTL_MS) {
    const info = await fetchJson<{ optionSymbols?: ExchangeSymbol[] }>(`${EAPI_BASE}/exchangeInfo`);
    exchangeInfoCache = { at: now, symbols: info.optionSymbols ?? [] };
  }
  return exchangeInfoCache.symbols.filter((s) => s.underlying === underlyingPair && s.status === "TRADING");
}

async function fetchSpotPrice(symbol: string): Promise<number> {
  try {
    const res = await fetchJson<{ price?: string }>(`${BINANCE_FUTURES_REST_URL}/fapi/v1/ticker/price?symbol=${symbol}`);
    const p = Number(res.price);
    return Number.isFinite(p) && p > 0 ? p : 0;
  } catch {
    return 0;
  }
}

async function fetchDvol(asset: string): Promise<{ dvol?: number; trend?: VolTrend }> {
  if (!DVOL_ASSETS.has(asset)) return {};
  try {
    const end = Date.now();
    const start = end - 4 * 3_600_000;
    const res = await fetchJson<{ result?: { data?: number[][] } }>(
      `${DERIBIT_BASE}/get_volatility_index_data?currency=${asset}&start_timestamp=${start}&end_timestamp=${end}&resolution=3600`,
    );
    const rows = res.result?.data ?? [];
    if (rows.length === 0) return {};
    const latest = rows[rows.length - 1]?.[4];
    const prev = rows[0]?.[4];
    if (latest === undefined) return {};
    const trend: VolTrend = prev === undefined ? "FLAT" : latest - prev >= 1 ? "RISING" : prev - latest >= 1 ? "FALLING" : "FLAT";
    return { dvol: latest, trend };
  } catch {
    return {};
  }
}

async function fetchSignedFlowMap(symbols: readonly string[]): Promise<Map<string, number>> {
  const flowMap = new Map<string, number>();
  const settled = await Promise.allSettled(
    symbols.map((sym) => fetchJson<{ qty: string; side: number }[]>(`${EAPI_BASE}/trades?symbol=${sym}&limit=30`)),
  );
  settled.forEach((res, idx) => {
    if (res.status !== "fulfilled") return;
    const net = res.value.reduce((sum, t) => sum + (Number(t.qty) || 0) * (Number(t.side) || 0), 0);
    if (net !== 0) flowMap.set(symbols[idx]!, net);
  });
  return flowMap;
}

async function fetchOiMap(asset: string, specs: readonly ExchangeSymbol[]): Promise<Map<string, number>> {
  const expiries = [...new Set(specs.map((s) => new Date(s.expiryDate).toISOString().slice(2, 10).replace(/-/g, "")))]
    .sort()
    .slice(0, MAX_EXPIRIES);
  const oiLists = await Promise.all(
    expiries.map((exp) => fetchJson<OiEntry[]>(`${EAPI_BASE}/openInterest?underlyingAsset=${asset}&expiration=${exp}`).catch(() => [])),
  );
  const oiMap = new Map<string, number>();
  for (const list of oiLists) for (const row of list) oiMap.set(row.symbol, Number(row.sumOpenInterest) || 0);
  return oiMap;
}

function mapContracts(
  specs: readonly ExchangeSymbol[],
  oiMap: ReadonlyMap<string, number>,
  markMap: ReadonlyMap<string, MarkEntry>,
  flowMap: ReadonlyMap<string, number>,
): OptionContractInput[] {
  const contracts: OptionContractInput[] = [];
  for (const s of specs) {
    const oi = oiMap.get(s.symbol) ?? 0;
    const mark = markMap.get(s.symbol);
    if (oi <= 0 || !mark) continue;
    contracts.push({
      symbol: s.symbol,
      side: s.side === "CALL" ? "call" : "put",
      strike: Number(s.strikePrice),
      expiryMs: s.expiryDate,
      openInterest: oi,
      iv: Math.max(0.05, Number(mark.markIV) || 0.7),
      delta: Number(mark.delta),
      gamma: Number(mark.gamma),
      netTakerFlow: flowMap.get(s.symbol),
    });
  }
  return contracts;
}

async function buildPositioning(symbol: string, asset: string): Promise<CryptoOptionsPositioning> {
  const underlyingPair = `${asset}USDT`;
  const [specs, markAll, spot, dvolInfo] = await Promise.all([
    getOptionSymbols(underlyingPair),
    fetchJson<MarkEntry[]>(`${EAPI_BASE}/mark`),
    fetchSpotPrice(underlyingPair),
    fetchDvol(asset),
  ]);
  if (specs.length === 0 || spot <= 0) return unavailableOptionsPositioning(symbol, spot);
  const oiMap = await fetchOiMap(asset, specs);
  const topActive = specs
    .filter((s) => (oiMap.get(s.symbol) ?? 0) > 0)
    .sort((a, b) => Math.abs(Number(a.strikePrice) - spot) - Math.abs(Number(b.strikePrice) - spot))
    .slice(0, 6)
    .map((s) => s.symbol);
  const flowMap = await fetchSignedFlowMap(topActive);
  const markMap = new Map(markAll.map((m) => [m.symbol, m]));
  const contracts = mapContracts(specs, oiMap, markMap, flowMap);
  return computeCryptoOptionsPositioning({
    symbol,
    underlying: asset,
    spot,
    contracts,
    dvol: dvolInfo.dvol,
    dvolTrend: dvolInfo.trend,
  });
}

/** GET /api/crypto/options?symbol=SOLUSDT -> normalized Binance Options GEX/DEX/Charm/Vanna + Deribit DVOL. */
export async function GET(req: NextRequest) {
  const symbol = (req.nextUrl.searchParams.get("symbol") ?? "BTCUSDT").toUpperCase();
  const asset = underlyingAssetOf(symbol);
  if (!SUPPORTED_UNDERLYINGS.has(asset)) {
    return NextResponse.json({ ok: true, positioning: unavailableOptionsPositioning(symbol, 0) });
  }
  const cached = cache.get(asset);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return NextResponse.json({ ok: true, positioning: cached.data }, { headers: { "Cache-Control": "no-store" } });
  }
  try {
    const positioning = await buildPositioning(symbol, asset);
    cache.set(asset, { at: Date.now(), data: positioning });
    return NextResponse.json({ ok: true, positioning }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return NextResponse.json(
      { ok: true, positioning: unavailableOptionsPositioning(symbol, 0), error: err instanceof Error ? err.message : String(err) },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
}
