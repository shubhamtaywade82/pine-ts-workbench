import type { CalloutLayout } from "@/lib/flowread-callout";
import type { FlowReadSnapshot } from "@/lib/flowread-engine";

export const FLOWREAD_CARD_SIZE = {
  compact: { width: 218, height: 30 },
  expanded: { width: 248, height: 220 },
} as const;

interface FlowReadHudProps {
  readonly snapshot: FlowReadSnapshot;
  readonly anchorLabel: string;
  readonly layout: CalloutLayout;
  readonly isExpanded: boolean;
  readonly onToggle: () => void;
  readonly onTurnOff: () => void;
}

const SIGNAL_TONE: Record<FlowReadSnapshot["confirmation"]["signal"], string> = {
  LONG_TRIGGER: "var(--up)",
  SHORT_TRIGGER: "var(--down)",
  WAIT: "var(--warn)",
};

const CRASH_TONE: Record<FlowReadSnapshot["crashRisk"]["level"], string> = {
  LOW: "#089981",
  ELEVATED: "#f7b731",
  HIGH: "#ff6d00",
  EXTREME: "#f23645",
};

const fmtUsd = (v: number): string =>
  Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : Math.abs(v) >= 1e3 ? `${(v / 1e3).toFixed(1)}k` : v.toFixed(0);

function ExpandedDetails({
  snapshot,
  crashTone,
  onTurnOff,
}: {
  readonly snapshot: FlowReadSnapshot;
  readonly crashTone: string;
  readonly onTurnOff: () => void;
}) {
  const { context, location, confirmation, crashRisk, options, sessionVp, rollingVp, plan } = snapshot;
  const vp = sessionVp ?? rollingVp;
  return (
    <div className="mt-1.5 space-y-1 text-muted-foreground">
      <p className="text-foreground">{confirmation.matrixRule}</p>
      <div className="flex justify-between"><span>1. Context</span><span className="text-foreground">{context.bias} · {context.vaPosition}</span></div>
      <div className="flex justify-between"><span>2. Location</span><span className="text-foreground">{location.zone}{location.atLvn ? " · LVN" : ""}</span></div>
      {vp && <div className="flex justify-between"><span>POC / VA</span><span className="text-foreground">{vp.poc.toFixed(2)} ({vp.val.toFixed(1)}–{vp.vah.toFixed(1)})</span></div>}
      {options?.optionsAvailable ? (
        <>
          <div className="flex justify-between">
            <span>GEX / DEX</span>
            <span className="text-foreground">${fmtUsd(options.netGexUsd)} / ${fmtUsd(options.netDexUsd)}</span>
          </div>
          <div className="flex justify-between">
            <span>Charm / Vanna</span>
            <span className="text-foreground">${fmtUsd(options.netCharmUsdPerDay)}/d · ${fmtUsd(options.netVannaUsdPerVolPct)}</span>
          </div>
          <div className="flex justify-between">
            <span>Flip / Walls</span>
            <span className="text-foreground">{options.gammaFlip?.toFixed(0) ?? "–"} · {options.putWall ?? "–"}/{options.callWall ?? "–"}</span>
          </div>
          {(options.dvol ?? options.atmIvPct) !== undefined && (
            <div className="flex justify-between">
              <span>{options.dvol !== undefined ? "DVOL" : "ATM IV"}</span>
              <span className="text-foreground">{(options.dvol ?? options.atmIvPct)!.toFixed(1)}% {options.dvolTrend ?? ""}</span>
            </div>
          )}
        </>
      ) : (
        <div className="flex justify-between"><span>Options</span><span>Unavailable (Futures-only)</span></div>
      )}
      {plan && (
        <div className="rounded border border-border/70 bg-muted/40 px-1.5 py-1 text-foreground">
          {plan.side.toUpperCase()} E {plan.entry.toFixed(2)} · SL {plan.stop.toFixed(2)} · TP {plan.target.toFixed(2)} ({plan.rr.toFixed(1)}R)
        </div>
      )}
      <div className="flex justify-between border-t border-border pt-1">
        <span>Crash Risk: <b style={{ color: crashTone }}>{crashRisk.level}</b></span>
        <button type="button" onClick={onTurnOff} className="hover:text-foreground hover:underline">Hide FlowRead</button>
      </div>
    </div>
  );
}

/** Dynamic chart-anchored FlowRead callout tooltip with an SVG leader line pointing to the location. */
export function FlowReadHud({ snapshot, anchorLabel, layout, isExpanded, onToggle, onTurnOff }: FlowReadHudProps) {
  const { context, confirmation, crashRisk } = snapshot;
  const tone = SIGNAL_TONE[confirmation.signal];
  const crashTone = CRASH_TONE[crashRisk.level];
  const size = isExpanded ? FLOWREAD_CARD_SIZE.expanded : FLOWREAD_CARD_SIZE.compact;
  const shortSig = confirmation.signal === "LONG_TRIGGER" ? "LONG" : confirmation.signal === "SHORT_TRIGGER" ? "SHORT" : "WAIT";
  const gammaTag = context.gammaRegime === "UNAVAILABLE" ? "FUT" : context.gammaRegime === "POSITIVE_GAMMA" ? "+GEX" : context.gammaRegime === "NEGATIVE_GAMMA" ? "-GEX" : "GEX";

  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
      {layout.showLeader && (
        <svg className="h-full w-full" aria-hidden="true">
          <polyline
            points={layout.leaderPoints}
            fill="none"
            stroke={tone}
            strokeWidth={1.3}
            strokeDasharray="3 3"
            strokeOpacity={0.85}
          />
          <circle cx={layout.anchorX} cy={layout.anchorY} r={7} fill={tone} fillOpacity={0.18} />
          <circle cx={layout.anchorX} cy={layout.anchorY} r={3.5} fill={tone} stroke="#000000" strokeWidth={1} />
        </svg>
      )}
      <div
        className="pointer-events-auto absolute rounded border bg-background/90 px-2 py-1 text-[10px] tabular-nums shadow-lg backdrop-blur-sm transition-[left,top] duration-100"
        style={{ left: layout.cardX, top: layout.cardY, width: size.width, borderColor: tone }}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onToggle}
          className="flex w-full items-center justify-between gap-1.5 text-left"
          aria-expanded={isExpanded}
          title="Click to expand FlowRead Strategy, Options Greeks & Crash Risk tooltip"
        >
          <span className="truncate font-semibold" style={{ color: tone }}>
            {shortSig} · {gammaTag} · {anchorLabel}
          </span>
          <span className="flex shrink-0 items-center gap-1">
            <span className="font-semibold" style={{ color: crashTone }}>CR {crashRisk.score}/6</span>
            <span className="text-muted-foreground">{isExpanded ? "▴" : "▾"}</span>
          </span>
        </button>
        {isExpanded && <ExpandedDetails snapshot={snapshot} crashTone={crashTone} onTurnOff={onTurnOff} />}
      </div>
    </div>
  );
}
