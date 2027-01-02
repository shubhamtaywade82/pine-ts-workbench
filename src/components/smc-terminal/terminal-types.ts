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

export type ThemeName = "ion" | "dark" | "black" | "classic" | "ultra" | "nord" | "light";
export type CandleStyle = "hollow" | "solid";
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
  { mark: "▤", name: "VP / LVN", meaning: "session volume profile: POC, VAH/VAL & fast-travel LVNs", color: "var(--cyan)" },
  { mark: "▒", name: "LRLR", meaning: "liquidity run: thin road from a busy zone to the next, with entry, stop and target", color: "var(--violet)" },
  { mark: "γ", name: "GEX / FLIP", meaning: "options dealer call/put walls, gamma flip & negative pivot", color: "var(--magenta)" },
];

/** One palette for both the CSS chrome (as custom properties) and the canvas painters. Hex only: painters mix alpha in. */
export interface ThemeColors {
  readonly label: string;
  readonly scheme: "dark" | "light";
  readonly bg0: string; readonly bg1: string; readonly surface: string; readonly surface2: string; readonly overlay: string;
  readonly line: string; readonly line2: string; readonly text: string; readonly muted: string; readonly faint: string;
  readonly bid: string; readonly ask: string;
  readonly amber: string; readonly cyan: string; readonly lime: string; readonly violet: string; readonly magenta: string;
  /** False drops the tinted background glow, so the backdrop is the bare bg0. */
  readonly glow: boolean;
}

const ION_SURFACES = {
  bg0: "#04070F", bg1: "#070D1A", surface: "#0B1424", surface2: "#101C30", overlay: "#152441",
  line: "#182742", line2: "#24375E", text: "#E9EFFA", muted: "#8CA0BF", faint: "#5A6C8C",
} as const;

export const THEMES: Record<ThemeName, ThemeColors> = {
  ion: {
    label: "Ion", scheme: "dark", glow: true, ...ION_SURFACES, bid: "#19E3B1", ask: "#FF4D6D",
    amber: "#FFB224", cyan: "#3FC1FF", lime: "#9BE84C", violet: "#8F7BFF", magenta: "#C77DFF",
  },
  // Neutral greys with no blue cast, for long sessions where the tinted Ion background tires the eye.
  dark: {
    label: "Dark", scheme: "dark", glow: true,
    bg0: "#0B0E11", bg1: "#111418", surface: "#181A20", surface2: "#1E2329", overlay: "#2B3139",
    line: "#2B3139", line2: "#3C434D", text: "#EAECEF", muted: "#929AA5", faint: "#5E6673",
    bid: "#0ECB81", ask: "#F6465D", amber: "#F0B90B", cyan: "#3DA9FC", lime: "#9BD84C", violet: "#9C7CFF", magenta: "#D07CF0",
  },
  // Pure #000 for OLED panels and dark rooms: no glow, panels only a step above black.
  black: {
    label: "Black", scheme: "dark", glow: false,
    bg0: "#000000", bg1: "#000000", surface: "#0A0A0A", surface2: "#111111", overlay: "#1A1A1A",
    line: "#1C1C1C", line2: "#2A2A2A", text: "#E6E6E6", muted: "#8A8A8A", faint: "#555555",
    bid: "#00D395", ask: "#FF3B5C", amber: "#FFB224", cyan: "#3FC1FF", lime: "#9BE84C", violet: "#9C7CFF", magenta: "#D07CF0",
  },
  classic: {
    label: "Classic", scheme: "dark", glow: true,
    bg0: "#131722", bg1: "#161A25", surface: "#1E222D", surface2: "#232734", overlay: "#2A2E39",
    line: "#2A2E39", line2: "#363A45", text: "#D1D4DC", muted: "#9598A1", faint: "#6A6D78",
    bid: "#26A69A", ask: "#EF5350", amber: "#FF9800", cyan: "#42A5F5", lime: "#9CCC65", violet: "#7E57C2", magenta: "#BA68C8",
  },
  // Okabe-Ito hues: buy/sell and every accent stay distinct under the common colour-vision deficiencies.
  ultra: {
    label: "Colour-safe", scheme: "dark", glow: true, ...ION_SURFACES, bid: "#56B4E9", ask: "#E69F00",
    amber: "#F0E442", cyan: "#7FD3FF", lime: "#009E73", violet: "#CC79A7", magenta: "#D55E00",
  },
  nord: {
    label: "Nord", scheme: "dark", glow: true,
    bg0: "#1F232B", bg1: "#242933", surface: "#2E3440", surface2: "#3B4252", overlay: "#434C5E",
    line: "#3B4252", line2: "#4C566A", text: "#ECEFF4", muted: "#A3ABBA", faint: "#6E7889",
    bid: "#A3BE8C", ask: "#BF616A", amber: "#EBCB8B", cyan: "#88C0D0", lime: "#8FBCBB", violet: "#B48EAD", magenta: "#D08770",
  },
  light: {
    label: "Light", scheme: "light", glow: true,
    bg0: "#F3F6FB", bg1: "#FFFFFF", surface: "#FFFFFF", surface2: "#EEF2F8", overlay: "#E2E9F4",
    line: "#DCE3EE", line2: "#C3CEDF", text: "#131A2A", muted: "#4E5D78", faint: "#7D8AA1",
    bid: "#089981", ask: "#F23645", amber: "#B86E00", cyan: "#1E6FD9", lime: "#4D8F00", violet: "#6A4FE0", magenta: "#A63BC4",
  },
};

/** The palette as the CSS custom properties the stylesheet reads. */
export function themeCssVars(t: ThemeColors): Record<string, string> {
  return {
    "--bg0": t.bg0, "--bg1": t.bg1, "--surface": t.surface, "--surface2": t.surface2, "--overlay": t.overlay,
    "--line": t.line, "--line2": t.line2, "--text": t.text, "--muted": t.muted, "--faint": t.faint,
    "--bid": t.bid, "--ask": t.ask, "--amber": t.amber, "--cyan": t.cyan, "--lime": t.lime, "--violet": t.violet,
    "--magenta": t.magenta, "--glow": t.glow ? "1" : "0", colorScheme: t.scheme,
  };
}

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
  /** Session/Rolling Volume Profile (POC, VAH/VAL, LVNs). */
  vp: boolean;
  /** Low-resistance liquidity run: the road, its edge and target, and past triggers. */
  lrlr: boolean;
  /** Crypto Options GEX levels (Call/Put walls, Gamma Flip). */
  gex: boolean;
  pulled: boolean;
  /** Ladder price grouping the user picked; 0 means automatic, sized to the symbol and timeframe. */
  binOverride: number;
  rayScale: number;
  ladderW: number;
  glow: number;
  density: number;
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
