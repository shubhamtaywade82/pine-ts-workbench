import React, { useEffect, useState } from "react";
import styles from "./smc-terminal.module.css";
import { binOptions } from "./terminal-simulation";
import { fmtP, tickDecimals } from "./terminal-formatters";
import { THEMES, type CandleStyle, type TerminalParams, type ThemeName } from "./terminal-types";

interface TerminalDeckProps {
  params: TerminalParams;
  isLiveFeed: boolean;
  isPlaying: boolean;
  playhead: number;
  totalBars: number;
  seed: number;
  tick: number;
  /** Last price and the automatic ladder bin, for the bin choices and the Auto label. */
  ladder: { price: number; autoBin: number };
  onTogglePlay: () => void;
  onStep: () => void;
  onScrub: (val: number) => void;
  onToggleFollow: () => void;
  onReseed: () => void;
  onParamChange: <K extends keyof TerminalParams>(key: K, val: TerminalParams[K]) => void;
  onResetView: () => void;
  onExportPng: () => void;
}

const LAYER_KEYS = ["rays", "ladder", "vp", "lrlr", "gex", "fvg", "bos", "ob", "liq", "pd", "flow", "candles", "anatomy", "formations", "oi", "ma", "indicators", "filled", "vol", "grid", "pulled"] as const;
type SliderKey = "zoom" | "rayScale" | "ladderW" | "gridAlpha" | "glow";

const SLIDERS: ReadonlyArray<{ key: SliderKey; label: string; min: number; max: number; step: number }> = [
  { key: "zoom", label: "ZOOM", min: 40, max: 220, step: 1 },
  { key: "rayScale", label: "RAIL SCALE", min: 0.4, max: 2, step: 0.1 },
  { key: "ladderW", label: "LADDER W", min: 40, max: 180, step: 5 },
  { key: "gridAlpha", label: "GRID", min: 0, max: 1, step: 0.05 },
  { key: "glow", label: "GLOW", min: 0, max: 1, step: 0.05 },
];

interface FieldProps {
  label: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  onChange: (val: number) => void;
}

function RangeField({ label, min, max, step, value, onChange }: FieldProps): React.JSX.Element {
  return (
    <div className={styles.deckField}>
      <label>{label}</label>
      <input type="range" className={styles.rangeInput} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

function PanelGroup({ label, children }: { label: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className={styles.deckGrp}>
      <span className={styles.deckLabel}>{label}</span>
      <div className={styles.deckRow} style={{ flexWrap: "wrap" }}>{children}</div>
    </div>
  );
}

type ParamChange = TerminalDeckProps["onParamChange"];

function SettingsPanel({ params, seed, tick, ladder, onParamChange, onReseed, onResetView, onExportPng }: Pick<TerminalDeckProps, "params" | "seed" | "tick" | "ladder" | "onReseed" | "onResetView" | "onExportPng"> & { onParamChange: ParamChange }): React.JSX.Element {
  return (
    <div className={styles.deckPanel} data-deck aria-label="Chart settings">
      <PanelGroup label="LAYERS">
        {LAYER_KEYS.map((key) => (
          <button key={key} type="button" className={`${styles.ctl} ${params[key] ? styles.ctlOn : ""}`} onClick={() => onParamChange(key, !params[key])}>
            {key === "vol" ? "VOLUME" : key.toUpperCase()}
          </button>
        ))}
      </PanelGroup>
      <PanelGroup label="VIEW">
        <select className={styles.sortSel} value={params.candle} onChange={(e) => onParamChange("candle", e.target.value as CandleStyle)}>
          <option value="hollow">Hollow</option>
          <option value="solid">Solid</option>
        </select>
        <select className={styles.sortSel} value={params.theme} onChange={(e) => onParamChange("theme", e.target.value as ThemeName)}>
          {(Object.keys(THEMES) as ThemeName[]).map((name) => <option key={name} value={name}>{THEMES[name].label}</option>)}
        </select>
        <select className={styles.sortSel} value={params.density} onChange={(e) => onParamChange("density", Number(e.target.value))}>
          <option value="0">Minimal</option>
          <option value="1">Balanced</option>
          <option value="2">Full</option>
        </select>
        <button type="button" className={styles.ctl} onClick={onResetView} title="Reset view (R / double-click)">⟲ RESET</button>
      </PanelGroup>
      <PanelGroup label="ENGINE">
        <select className={styles.sortSel} value={params.binOverride} onChange={(e) => onParamChange("binOverride", Number(e.target.value))} title="Ladder price grouping. Auto follows the symbol and timeframe.">
          <option value={0}>bin auto ({fmtP(ladder.autoBin, tickDecimals(tick))})</option>
          {binOptions(tick, ladder.price).map((step) => <option key={step} value={step}>bin {fmtP(step, tickDecimals(tick))}</option>)}
        </select>
        {SLIDERS.map(({ key, label, ...range }) => (
          <RangeField key={key} label={label} {...range} value={params[key]} onChange={(val) => onParamChange(key, val)} />
        ))}
      </PanelGroup>
      <PanelGroup label="ACTIONS">
        <button type="button" className={`${styles.ctl} ${styles.ctlExport}`} onClick={onExportPng} title="Export current frame as PNG">⤓ EXPORT PNG</button>
        <button type="button" className={styles.ctl} onClick={onReseed} title="Deterministic reseed (simulation)" style={{ color: "var(--violet)" }}>↻ RESEED · {seed}</button>
      </PanelGroup>
    </div>
  );
}

function ReplayControls({ params, isPlaying, playhead, totalBars, onTogglePlay, onStep, onScrub, onParamChange }: Pick<TerminalDeckProps, "params" | "isPlaying" | "playhead" | "totalBars" | "onTogglePlay" | "onStep" | "onScrub" | "onParamChange">): React.JSX.Element {
  return (
    <div className={styles.deckCluster}>
      <button type="button" className={`${styles.ctl} ${styles.ctlPlay}`} onClick={onTogglePlay} title="Play / pause (Space)">
        {isPlaying ? "❚❚ PAUSE" : "▶ PLAY"}
      </button>
      <button type="button" className={styles.ctl} onClick={onStep} title="Step one bar (→)">⇥ STEP</button>
      <select className={styles.sortSel} value={params.speed} onChange={(e) => onParamChange("speed", Number(e.target.value))} title="Replay speed">
        <option value="0.5">0.5×</option>
        <option value="1">1×</option>
        <option value="2">2×</option>
        <option value="4">4×</option>
      </select>
      <RangeField label="REPLAY POSITION" min={10} max={Math.max(11, totalBars - 1)} value={Math.floor(playhead)} onChange={onScrub} />
    </div>
  );
}

export function TerminalDeck(props: TerminalDeckProps): React.JSX.Element {
  const { params, isLiveFeed, onToggleFollow, onParamChange, onResetView } = props;
  const [isPanelOpen, setIsPanelOpen] = useState(false);

  useEffect(() => {
    if (!isPanelOpen) return undefined;
    const closeOnOutside = (e: PointerEvent) => { if (!(e.target as Element).closest("[data-deck]")) setIsPanelOpen(false); };
    const closeOnEscape = (e: KeyboardEvent) => { if (e.key === "Escape") setIsPanelOpen(false); };
    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => { document.removeEventListener("pointerdown", closeOnOutside); document.removeEventListener("keydown", closeOnEscape); };
  }, [isPanelOpen]);

  return (
    <>
      {isPanelOpen && <SettingsPanel {...props} />}
      <div className={styles.deck} data-deck aria-label="Control deck">
        {isLiveFeed
          ? <span className={styles.deckStatus}><i /> LIVE · Binance</span>
          : <ReplayControls {...props} onParamChange={onParamChange} />}
        <button
          type="button" className={`${styles.ctl} ${params.follow ? styles.ctlFollowOn : styles.ctlBackToLive}`}
          onClick={onToggleFollow} title="Follow price (F)"
        >
          {params.follow ? "⌖ FOLLOWING" : "⇥ BACK TO LATEST"}
        </button>
        <button
          type="button" className={`${styles.ctl} ${params.focus ? styles.ctlOn : ""}`} aria-pressed={params.focus}
          onClick={() => onParamChange("focus", !params.focus)}
          title="Focus: labels from the last 40 bars only, directional ones only, untouched zones within 3 ATR of price only. Signals that lost on the loaded history are hidden too, once they have 15+ trades."
        >
          ◎ {params.focus ? "FOCUS" : "SHOW ALL"}
        </button>
        <span className={styles.deckSpacer} />
        <button type="button" className={styles.ctl} onClick={onResetView} title="Reset zoom and view (R / double-click)">⟲ RESET VIEW</button>
        <button
          type="button" className={`${styles.ctl} ${isPanelOpen ? styles.ctlOn : ""}`} aria-expanded={isPanelOpen}
          onClick={() => setIsPanelOpen((open) => !open)} title="Layers, view and engine settings"
        >
          ⚙ SETTINGS {isPanelOpen ? "▾" : "▴"}
        </button>
      </div>
    </>
  );
}
