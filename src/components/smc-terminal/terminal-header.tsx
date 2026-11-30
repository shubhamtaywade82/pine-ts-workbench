import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import styles from "./smc-terminal.module.css";
import { fmtP, fmtT, fmtTf } from "./terminal-formatters";
import type { LiveStatus } from "./use-binance-live";
import type { MarketContext } from "./terminal-market-context";
import { ContextBadge } from "./terminal-context-badge";
import type { Venue } from "./terminal-venue";
import type { MarkPrice } from "@/lib/binance-perp-feed";
import { DerivsChips } from "./terminal-derivs-chips";
import { SECOND_TF, TERMINAL_SYMBOLS, TF_TO_INTERVAL } from "./terminal-types";

const SPOT_TFS = Object.keys(TF_TO_INTERVAL).map(Number).sort((a, b) => a - b);
const PERP_TFS = SPOT_TFS.filter((tf) => tf !== SECOND_TF);

const LIVE_STATUS_LABEL: Record<LiveStatus, string> = {
  live: "● LIVE BINANCE",
  connecting: "○ CONNECTING…",
  reconnecting: "⟳ RECONNECTING…",
  failed: "⚠ OFFLINE · RETRY",
};

/** Calls `close` on Escape or a pointer press outside `ref` while `isOpen`. */
function useDismiss(isOpen: boolean, ref: React.RefObject<HTMLElement | null>, close: () => void): void {
  useEffect(() => {
    if (!isOpen) return undefined;
    const onEvent = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) close(); };
    document.addEventListener("pointerdown", onEvent);
    document.addEventListener("keydown", onEvent);
    return () => { document.removeEventListener("pointerdown", onEvent); document.removeEventListener("keydown", onEvent); };
    // `close` is a fresh closure each render but always does the same thing.
  }, [isOpen, ref]);
}

function SymbolPicker({ symbol, venue, onChange }: { symbol: string; venue: Venue; onChange: (symbol: string) => void }): React.JSX.Element {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const current = TERMINAL_SYMBOLS.find((s) => s.ticker === symbol);
  useDismiss(isOpen, rootRef, () => setIsOpen(false));

  return (
    <div className={styles.symPicker} ref={rootRef}>
      <button type="button" className={styles.symBtn} aria-haspopup="listbox" aria-expanded={isOpen} onClick={() => setIsOpen((open) => !open)}>
        <span className={styles.pair}>{current?.displayName ?? symbol}</span>
        <span className={styles.symChevron}>{isOpen ? "▴" : "▾"}</span>
      </button>
      {isOpen && (
        <ul className={styles.symMenu} role="listbox" aria-label="Symbol">
          {TERMINAL_SYMBOLS.map((s) => (
            <li key={s.ticker} role="option" aria-selected={s.ticker === symbol}>
              <button type="button" className={`${styles.symItem} ${s.ticker === symbol ? styles.symItemOn : ""}`}
                onClick={() => { onChange(s.ticker); setIsOpen(false); }}>
                <span className={styles.symCoin}>{s.ticker.replace("USDT", "").slice(0, 3)}</span>
                <span className={styles.symName}>{s.displayName}</span>
                <span className={styles.symTag}>{venue === "perp" ? "PERP" : "SPOT"}</span>
                <span className={styles.symCheck}>{s.ticker === symbol ? "✓" : ""}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const FAVORITE_TFS_KEY = "smc-terminal:tf-favorites:v1";
const DEFAULT_FAVORITE_TFS = [SECOND_TF, 1, 5, 15, 60];
// Each switch refetches history; a trackpad flick fires dozens of wheel events, so only one step per window.
const WHEEL_STEP_MS = 180;

function loadFavoriteTfs(): number[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(FAVORITE_TFS_KEY) ?? "null");
    return Array.isArray(parsed) ? parsed.filter((tf): tf is number => typeof tf === "number") : DEFAULT_FAVORITE_TFS;
  } catch {
    return DEFAULT_FAVORITE_TFS;
  }
}

function useFavoriteTfs(): [number[], (tf: number) => void] {
  const [favorites, setFavorites] = useState<number[]>(DEFAULT_FAVORITE_TFS);
  useEffect(() => setFavorites(loadFavoriteTfs()), []);
  const toggle = (tf: number): void => setFavorites((current) => {
    const next = current.includes(tf) ? current.filter((f) => f !== tf) : [...current, tf];
    try { window.localStorage.setItem(FAVORITE_TFS_KEY, JSON.stringify(next)); } catch { /* favourites simply will not persist */ }
    return next;
  });
  return [favorites, toggle];
}

/** Steps `onChange` through `options` as the wheel turns over `ref`, one step per WHEEL_STEP_MS. */
function useWheelStep(ref: React.RefObject<HTMLElement | null>, options: number[], value: number, onChange: (next: number) => void): void {
  const latest = useRef({ options, value, onChange, lastStep: 0 });
  useEffect(() => { latest.current = { ...latest.current, options, value, onChange }; });

  useEffect(() => {
    const root = ref.current;
    if (!root) return undefined;
    // Native listener: React's onWheel is passive, so it cannot stop the page scrolling underneath.
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const w = latest.current;
      if (e.deltaY === 0 || e.timeStamp - w.lastStep < WHEEL_STEP_MS) return;
      const next = w.options[w.options.indexOf(w.value) + Math.sign(e.deltaY)];
      if (next === undefined) return;
      w.lastStep = e.timeStamp;
      w.onChange(next);
    };
    root.addEventListener("wheel", onWheel, { passive: false });
    return () => root.removeEventListener("wheel", onWheel);
  }, [ref]);
}

/** Starred timeframes inline, the rest in a dropdown; the mouse wheel over the strip steps through all of them. */
function TimeframePicker({ timeframes, timeframe, onChange }: { timeframes: number[]; timeframe: number; onChange: (tf: number) => void }): React.JSX.Element {
  const [isOpen, setIsOpen] = useState(false);
  const [favorites, toggleFavorite] = useFavoriteTfs();
  const rootRef = useRef<HTMLDivElement>(null);
  useDismiss(isOpen, rootRef, () => setIsOpen(false));
  useWheelStep(rootRef, timeframes, timeframe, onChange);

  const inline = timeframes.filter((tf) => favorites.includes(tf) || tf === timeframe);
  return (
    <div className={`${styles.tfs} ${styles.symPicker}`} ref={rootRef} role="tablist" aria-label="Timeframe" title="Scroll to change timeframe">
      {inline.map((tf) => (
        <button key={tf} type="button" className={`${styles.tfBtn} ${timeframe === tf ? styles.tfBtnOn : ""}`} onClick={() => onChange(tf)}>
          {fmtTf(tf)}
        </button>
      ))}
      <button type="button" className={styles.tfBtn} aria-haspopup="listbox" aria-expanded={isOpen} aria-label="All timeframes" onClick={() => setIsOpen((open) => !open)}>
        {isOpen ? "▴" : "▾"}
      </button>
      {isOpen && (
        <ul className={`${styles.symMenu} ${styles.tfMenu}`} role="listbox" aria-label="All timeframes">
          {timeframes.map((tf) => (
            <li key={tf} role="option" aria-selected={tf === timeframe} className={styles.tfItemRow}>
              <button type="button" className={`${styles.symItem} ${tf === timeframe ? styles.symItemOn : ""}`} onClick={() => { onChange(tf); setIsOpen(false); }}>
                <span className={styles.symName}>{fmtTf(tf)}</span>
              </button>
              <button type="button" className={styles.tfStar} aria-pressed={favorites.includes(tf)} aria-label={`Show ${fmtTf(tf)} in the bar`} onClick={() => toggleFavorite(tf)}>
                {favorites.includes(tf) ? "★" : "☆"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Binance spot or USDⓈ-M perpetual for the same pair. Switching starts a fresh session on the other market. */
function VenueToggle({ venue, onChange }: { venue: Venue; onChange: (venue: Venue) => void }): React.JSX.Element {
  return (
    <span className={styles.venueToggle} role="group" aria-label="Market">
      <span className={styles.venueLabel}>BINANCE</span>
      {(["spot", "perp"] as const).map((v) => (
        <button key={v} type="button" className={v === venue ? styles.venueOn : ""} aria-pressed={v === venue} onClick={() => onChange(v)}
          title={v === "perp" ? "USDⓈ-M perpetual futures" : "Spot market"}>
          {v.toUpperCase()}
        </button>
      ))}
    </span>
  );
}

interface TerminalHeaderProps {
  curPrice: number;
  priceDecimals: number;
  openPrice: number;
  timeframe: number;
  symbol: string;
  context?: MarketContext;
  onSymbolChange: (symbol: string) => void;
  venue: Venue;
  mark?: MarkPrice;
  onVenueChange: (venue: Venue) => void;
  currentTime: number;
  isSoundOn: boolean;
  isHalted: boolean;
  isLiveFeed: boolean;
  liveStatus: LiveStatus;
  onRetry: () => void;
  levelCount: number;
  onTimeframeChange: (tf: number) => void;
  onToggleSound: () => void;
  isLightTheme: boolean;
  onToggleTheme: () => void;
  onToggleKill: () => void;
  onToggleLiveFeed: () => void;
  onToggleSidebar: () => void;
}

export function TerminalHeader({
  curPrice, priceDecimals, openPrice, timeframe, symbol, venue, mark, onVenueChange, context, onSymbolChange, currentTime, isSoundOn, isHalted,
  isLiveFeed, liveStatus, onRetry, levelCount, onTimeframeChange,
  onToggleSound, isLightTheme, onToggleTheme, onToggleKill, onToggleLiveFeed, onToggleSidebar,
}: TerminalHeaderProps): React.JSX.Element {
  const delta = curPrice - openPrice;
  const pct = openPrice ? (delta / openPrice) * 100 : 0;
  const isUp = delta >= 0;

  return (
    <header className={styles.header}>
      <div className={styles.brand}>
        <svg viewBox="0 0 26 26" fill="none" style={{ width: 26, height: 26, flex: "none" }} aria-hidden="true">
          <rect x="1" y="1" width="24" height="24" rx="6" stroke="#24375E" />
          <path d="M6 17 L10 11 L13 14 L17 7 L20 10" stroke="#3FC1FF" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="8.6" y="12.5" width="2.8" height="6" rx="0.7" fill="#19E3B1" />
          <rect x="15.6" y="8.5" width="2.8" height="7" rx="0.7" fill="#FF4D6D" />
          <circle cx="20" cy="10" r="1.6" fill="#FFB224" />
        </svg>
        <div>
          <b>NEMESIS</b>
          <span>SMC CONFLUENCE v9</span>
        </div>
      </div>
      <div className={styles.vsep} />
      <div className={styles.sym}>
        <SymbolPicker symbol={symbol} venue={venue} onChange={onSymbolChange} />
        <VenueToggle venue={venue} onChange={onVenueChange} />
        <ContextBadge context={context} />
        <span className={`${styles.hdrPrice} ${isUp ? styles.up : styles.dn}`}>{fmtP(curPrice, priceDecimals)}</span>
        <span className={`${styles.hdrDelta} ${isUp ? styles.deltaUp : styles.deltaDn}`} title="Change over the last 24 hours">
          {isUp ? "+" : ""}{pct.toFixed(2)}%
        </span>
      </div>
      {venue === "perp" && <DerivsChips mark={mark} last={curPrice} decimals={priceDecimals} />}
      <TimeframePicker timeframes={venue === "perp" ? PERP_TFS : SPOT_TFS} timeframe={timeframe} onChange={onTimeframeChange} />
      <div style={{ flex: 1 }} />
      <span className={styles.clock}>{currentTime ? fmtT(currentTime) : "—"} · {isLiveFeed ? "live ws" : "sim"}</span>
      <button
        type="button"
        className={isLiveFeed && liveStatus === "live" ? styles.badgeLive : styles.badgeDry}
        onClick={isLiveFeed && liveStatus === "failed" ? onRetry : onToggleLiveFeed}
        title={isLiveFeed && liveStatus === "failed" ? "Retry now" : "Click to toggle between real Binance WebSocket and Replay Simulation"}
      >
        {isLiveFeed ? LIVE_STATUS_LABEL[liveStatus] : "DRY-RUN SIM"}
      </button>
      <button type="button" className={styles.hbtn} onClick={onToggleTheme} title={isLightTheme ? "Switch to dark mode" : "Switch to light mode"} aria-label={isLightTheme ? "Dark mode" : "Light mode"}>
        {isLightTheme ? "☾" : "☀"}
      </button>
      <button
        type="button"
        className={`${styles.hbtn} ${isSoundOn ? styles.sndOn : ""}`}
        onClick={onToggleSound}
        title="Mute all sound (M)"
      >
        <svg viewBox="0 0 16 16" fill="none" style={{ width: 14, height: 14 }}>
          <path d="M2 6v4h3l4 3V3L5 6H2z" fill="currentColor" />
          <path
            d="M11 5.5c1.4 1.4 1.4 3.6 0 5M12.8 3.8c2.4 2.4 2.4 6 0 8.4"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
            style={{ opacity: isSoundOn ? 1 : 0.15 }}
          />
        </svg>
        <span>{isSoundOn ? "SOUND ON" : "MUTED"}</span>
      </button>
      <button
        type="button"
        className={`${styles.hbtn} ${styles.killBtn} ${isHalted ? styles.killEngaged : ""}`}
        onClick={onToggleKill}
        title="Halt engine (K)"
      >
        {isHalted ? "⏻ RESUME ENGINE" : "⏻ KILL SWITCH"}
      </button>
      <Link href="/" className={styles.hbtn} title="Return to Multi-Chart Workbench">
        <span>◫ WORKBENCH</span>
      </Link>
      <button
        type="button"
        className={`${styles.hbtn} ${styles.sideToggle}`}
        onClick={onToggleSidebar}
        title="Confluence panel"
      >
        ☰ <span className={styles.sideCnt}>{levelCount}</span>
      </button>
    </header>
  );
}
