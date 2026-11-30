export const SEEDS = [1337, 4242, 9001, 2718, 3141, 8080] as const;
// Tick of the simulated (non-live) market; live mode uses the symbol's real tick.
export const BASE_BIN = 0.05;
export const NORMAL = 220;
export const SESSION_BARS = 240;
export const START_PLAY = 200;
export const MAX_BARS = 900;
// Timeframes are keyed in minutes, so the 1-second interval is a fractional minute.
export const SECOND_TF = 1 / 60;
// Every kline interval Binance serves; 1s exists on spot only.
export const TF_TO_INTERVAL: Record<number, ChartInterval> = {
  [SECOND_TF]: "1s", 1: "1m", 3: "3m", 5: "5m", 15: "15m", 30: "30m", 60: "1h", 120: "2h", 240: "4h",
  1440: "1d", 10080: "1w", 43200: "1M",
};
export const TF_MS: Record<number, number> = Object.fromEntries(
  Object.entries(TF_TO_INTERVAL).map(([tf, interval]) => [tf, INTERVAL_MS[interval]]),
);

import { INTERVAL_MS, SUPPORTED_SYMBOLS, type ChartInterval } from "@/lib/public-binance-feed";

// Crypto only: the terminal needs the Binance depth and trade feeds, which the Indian-market entries don't have.
export const TERMINAL_SYMBOLS = SUPPORTED_SYMBOLS.filter((s) => s.provider === "binance");
export const DEFAULT_SYMBOL = "SOLUSDT";

export type ThemeName = "ion" | "classic" | "ultra";
export type CandleStyle = "hollow" | "solid";
export type RaySpan = "birth" | "window" | "full";
export type WallEventType = "wall" | "pull" | "held" | "brk";
export type LevelFilter = "all" | "bid" | "ask" | "evt" | "dom";
export type SortOption = "dist" | "size" | "new";

export const LEGEND_ITEMS: ReadonlyArray<{ mark: string; name: string; meaning: string; color: string }> = [
  { mark: "▭", name: "FVG", meaning: "fair value gap: price skipped this zone", color: "var(--cyan)" },
  { mark: "━", name: "BOS / CHoCH", meaning: "structure break / trend change", color: "var(--text)" },
  { mark: "▣", name: "OB", meaning: "order block: last candle before a move", color: "var(--violet)" },
  { mark: "═", name: "EQH / EQL", meaning: "equal highs/lows: stops pool here", color: "var(--amber)" },
  { mark: "▲", name: "PATTERN", meaning: "named candle pattern; dashed box = formation", color: "var(--bid)" },
  { mark: "◢", name: "FORMATION", meaning: "triangle / wedge / range / double top, with break & target", color: "var(--cyan)" },
  { mark: "〰", name: "EMA / VWAP", meaning: "cyan EMA 9, violet EMA 21, amber dashed session VWAP", color: "var(--cyan)" },
  { mark: "⚑", name: "EVENTS", meaning: "EMA/VWAP cross, RSI divergence, squeeze & break", color: "var(--muted)" },
  { mark: "●", name: "LIQUIDATION", meaning: "perp only: red = longs liquidated, green = shorts (sampled)", color: "var(--ask)" },
  { mark: "?", name: "forming", meaning: "pattern on the open candle, may vanish", color: "var(--muted)" },
  { mark: "◎", name: "ABS", meaning: "absorption: heavy trading, price stuck", color: "var(--bid)" },
  { mark: "⬚", name: "EXH", meaning: "exhaustion: push fading, volume dying", color: "var(--ask)" },
  { mark: "↗", name: "CVD div", meaning: "price and buy/sell flow disagree", color: "var(--lime)" },
  { mark: "▤", name: "ladder", meaning: "resting orders per price, right edge", color: "var(--muted)" },
  { mark: "▮", name: "wall", meaning: "unusually big resting order", color: "var(--violet)" },
  { mark: "◎", name: "held", meaning: "wall was tested and survived", color: "var(--lime)" },
  { mark: "✕", name: "pulled", meaning: "wall vanished (cancelled or filled)", color: "var(--amber)" },
];

export interface ThemeColors {
  readonly bid: string;
  readonly ask: string;
}

export const THEMES: Record<ThemeName, ThemeColors> = {
  ion: { bid: "#19E3B1", ask: "#FF4D6D" },
  classic: { bid: "#22D07E", ask: "#FF5A52" },
  ultra: { bid: "#8F7BFF", ask: "#FFB224" },
};

export interface Bar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  buyR: number;
  path: number[];
  /** Perpetuals: open interest at the bar close, when Binance publishes it for this timeframe. */
  oi?: number;
}

export interface BigWall {
  idx: number;
  born: number;
  side: "bid" | "ask";
  size: number;
  /** Already resting when the feed connected, so its true age is unknown and `born` is only "first seen". */
  inherited?: boolean;
}

export interface MarketEvent {
  bar: number;
  type: WallEventType;
  price: number;
  size: number;
  side: "bid" | "ask";
  /** Wall-clock ms for live events; lets visuals fade in seconds rather than in bars. */
  at?: number;
}

export interface FvgZone {
  lo: number;
  hi: number;
  start: number;
  side: "bull" | "bear";
  filled: number | null;
}

export interface TerminalParams {
  zoom: number;
  candle: CandleStyle;
  theme: ThemeName;
  rays: boolean;
  ladder: boolean;
  fvg: boolean;
  filled: boolean;
  vol: boolean;
  grid: boolean;
  gridAlpha: number;
  bos: boolean;
  ob: boolean;
  liq: boolean;
  pd: boolean;
  /** Absorption/exhaustion marks, CVD strip and CVD divergences. */
  flow: boolean;
  /** Named candlestick patterns (hammer, harami, soldiers…) on the chart. */
  candles: boolean;
  /** The measured reason under the newest pattern labels, e.g. "LOWER WICK 5.2x BODY". */
  anatomy: boolean;
  /** Triangles, wedges, ranges and double tops/bottoms, with breakouts, retests and targets. */
  formations: boolean;
  /** Focus mode: only recent, directional labels whose signal has not been shown by history to lose. */
  focus: boolean;
  /** Perpetuals: open-interest strip and liquidation bubbles on the chart. */
  oi: boolean;
  /** EMA 9/21 and session VWAP lines. */
  ma: boolean;
  /** Indicator events: EMA/VWAP crosses, RSI divergence, Bollinger squeeze and its break. */
  indicators: boolean;
  pulled: boolean;
  bin: number;
  rayScale: number;
  ladderW: number;
  glow: number;
  density: number;
  raySpan: RaySpan;
  speed: number;
  follow: boolean;
  /** Desktop sidebar width in px; the drag handle commits it on release. */
  sideW: number;
  sideCollapsed: boolean;
}

export interface PlotLayout {
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
  b: number;
}

export interface ViewportState {
  center: number;
  visible: number;
  tCenter: number;
  tVisible: number;
  minP: number;
  maxP: number;
  tMinP: number;
  tMaxP: number;
}

/** A drawn chart label the pointer can hover for its details. */
export interface LabelHit {
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  lines: string[];
  color: string;
  /** The journal trigger this label corresponds to, when it has a side to score. */
  signal?: { kind: string; dir: 1 | -1 };
}

export interface RayHit {
  price: number;
  y: number;
  x0: number;
  x1: number;
  size: number;
  side: "bid" | "ask";
  born: number;
  inherited?: boolean;
}

export interface ToastItem {
  id: string;
  msg: string;
  kind?: "warn" | "danger" | "ok";
}
