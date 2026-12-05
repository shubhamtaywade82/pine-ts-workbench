# FLOW-001: FlowRead Crypto Futures Order Flow and Options Positioning Engine (Charts + SMC Terminal)

## Overview
Adapts the five FLOWREAD frameworks (LVN Checklist, CVD x Gamma Cheat Sheet, Options Flow Greeks, 3-Step Checklist, and Crash Checklist) into a unified, deterministic **Crypto Futures Order Flow & Options Positioning Engine (v1.0)** across both the Multi-Chart Workbench (`/`) and the SMC Confluence Terminal (`/smc-terminal`), targeting `BTCUSDT`, `ETHUSDT`, `SOLUSDT`, and other liquid Binance contracts.

The architecture strictly separates:
- **Layer 1 (Directly Observable Futures/Spot Order Flow):** Volume Profile (POC, VAH, VAL, HVN, LVN), CVD, Bar Delta, Absorption, Exhaustion, CVD Divergence, Open Interest quadrants, Funding Rate, and Basis.
- **Layer 2 (Options Positioning Overlay):** Binance Options (`eapi.binance.com`) and Deribit DVOL (`www.deribit.com`) ingestion with analytical Black-Scholes DEX, GEX, Charm ($\partial\Delta/\partial t$), Vanna ($\partial\Delta/\partial\sigma$), Gamma Flip, and Call/Put walls, explicitly distinguishing flow-weighted vs OI-convention dealer positioning and falling back cleanly to `FUTURES_ONLY` when a contract lacks an options chain.
- **Layer 3 (Combined Strategy & Risk Filter):** 3-Step FlowRead decision matrix (Context -> Location -> Confirmation), 6-Factor Crash Risk Filter (`0..6`), risk-first Trade Plan, and Position Monitoring state.

## Problem
Currently, neither the Multi-Chart Workbench (`/`) nor the SMC Confluence Terminal (`/smc-terminal`) computes Volume Profile (POC/VAH/VAL/HVN/LVN), crypto options Greeks (GEX/DEX/Charm/Vanna/Gamma Flip + DVOL), the CVD x Gamma decision matrix, or the 6-Factor Crash Risk Filter. Traders cannot see fast-travel LVN zones alongside absorption/exhaustion, cannot distinguish positive-gamma mean-reversion regimes from negative-gamma trend-acceleration regimes, and have no structured crash risk filter or unified FlowRead execution plan on either surface.

## Scope
### In Scope
- Formal specification of Volume Profile (Session UTC and Rolling), Absorption/Exhaustion formulas, Black-Scholes Greeks (Delta, Gamma, Charm, Vanna), dealer GEX/DEX estimation with explicit methodology labeling, CVD x Gamma decision matrix, 6-Factor Crash Risk Filter, and risk-first execution rules.
- Pure deterministic Volume Profile & Order Flow engine (`src/lib/flowread-profile.ts`) computing POC, VAH/VAL (70% value area), HVNs, LVNs, CVD, absorption, exhaustion, and CVD divergences.
- Pure Black-Scholes crypto options analytics (`src/lib/crypto-options.ts`) computing GEX, DEX, Charm, Vanna, Gamma Flip, Call/Put walls, and ATM IV / DVOL sensitivity, supporting explicit `flow-weighted` and `oi-convention` modes plus graceful `optionsAvailable: false` fallback.
- Server-side Next.js API route (`src/app/api/crypto/options/route.ts`) aggregating Binance Options API (`exchangeInfo`, `openInterest`, `mark`, `trades`) and Deribit DVOL with 30-second server caching.
- Unified FlowRead strategy engine (`src/lib/flowread-engine.ts`) implementing 3-Step Context -> Location -> Confirmation, 6-Factor Crash Risk Filter (`0..6`), Risk-First Trade Plan, and Position Monitoring (`HOLD | REDUCE | EXIT | TRAIL`).
- Charts Workbench (`/`) integration: `useFlowRead` hook, `flowread-chart-levels.ts` chart drawings (POC, VAH/VAL, LVN bands, GEX/Gamma Flip walls, Absorption/Exhaustion markers), `OrderFlowSettings` toggles, and `FlowReadHud` panel on `ChartCell`.
- SMC Terminal (`/smc-terminal`) integration: `useCryptoOptions` hook, `terminal-vp-painter.ts` (Volume Profile histogram + POC/VA/LVN canvas layer), `terminal-gex-painter.ts` (GEX walls + Gamma Flip canvas layer), `TerminalFlowReadPanel` sidebar tab with one-click `"APPLY TO PLAN"`, `TerminalDeck` layer toggles (`VP`, `GEX`), `TerminalAiSnapshot` facts enrichment, and `TerminalSignalPanel` FlowRead signal backtesting.

### Out of Scope
- Automated live order execution or modifying Exchange API order placement.
- Persistent tick-by-tick archival database for multi-year options/aggTrade backfills (uses in-session bars, live streams, and cached chain snapshots).
- Equity/NSE DhanHQ options re-architecture (existing `/api/options/*` Dhan integration remains untouched).

## Actors
- Crypto Futures Trader: Evaluates Context, Location, Confirmation, Crash Risk, and Trade Plan on Charts and SMC Terminal.
- FlowRead Engine: Deterministic TypeScript library producing `FlowReadSnapshot` from OHLCV, futures positioning, and optional crypto options positioning.
- Options Proxy Route: Next.js route fetching and caching Binance Options and Deribit DVOL data without exposing browser CORS issues.

## Functional Requirements
- REQ-001: `computeVolumeProfile` shall calculate Session (00:00 UTC) and Rolling Volume Profile histograms returning POC, VAH, VAL (70% volume coverage), HVN peaks, and LVN fast-travel valleys.
- REQ-002: `analyzeOrderFlowSeries` shall calculate CVD, bar delta, absorption marks (high volume >= 2x baseline, directional imbalance, low price displacement), exhaustion marks (fading volume after directional move), and swing-to-CVD divergences.
- REQ-003: `computeCryptoOptionsPositioning` shall analytically compute Delta, Gamma, Charm, and Vanna per strike, aggregate net GEX/DEX/Charm/Vanna, identify Gamma Flip, Call Wall, Put Wall, and Max Negative GEX strike, and label positioning methodology (`flow-weighted` vs `oi-convention`).
- REQ-004: `/api/crypto/options` shall return normalized options positioning and DVOL/ATM IV for supported underlyings (`BTC`, `ETH`, `SOL`, `BNB`, `XRP`, `DOGE`) and return `{ ok: true, optionsAvailable: false }` gracefully for unsupported symbols.
- REQ-005: `evaluateFlowRead` shall produce Context (`BULLISH | BEARISH | RANGE | NO_TRADE`), Location (`SUPPORT | RESISTANCE | BREAKOUT_ZONE | NO_TRADE`), Confirmation (`LONG_TRIGGER | SHORT_TRIGGER | WAIT`) enforcing the CVD x Gamma matrix (or explicitly tagged `FUTURES_ONLY` baseline when options are unavailable), and a 6-Factor Crash Risk Score (`0..6`).
- REQ-006: Charts Workbench (`/`) shall render Volume Profile / LVN / GEX chart drawings and a collapsible `FlowReadHud` panel on `ChartCell` controllable via `OrderFlowSettings`.
- REQ-007: SMC Terminal (`/smc-terminal`) shall paint Volume Profile + LVNs and Options GEX levels on the canvas with `VP`/`GEX` deck toggles, display the `FLOWREAD` sidebar tab with `"APPLY TO PLAN"`, enrich `buildAiSnapshot`, and evaluate `FLOWREAD` signals in `TerminalSignalPanel`.

## Non-Functional Requirements
- NFR-001: Functions <= 30 lines, files <= 300 lines, nesting <= 3 levels, strict TypeScript with no `any`.
- NFR-002: All calculations remain deterministic and pure in `src/lib/` so Charts, SMC Terminal, backtesting, and AI snapshots share identical logic.
- NFR-003: Options API failures or unsupported altcoins must never block futures order-flow rendering.

## Acceptance Criteria
- ACC-001: Unit tests verify POC, VAH/VAL (70% area), HVN/LVN detection, CVD, absorption, and exhaustion on deterministic bar series.
- ACC-002: Unit tests verify analytical Black-Scholes Greeks (Delta, Gamma, Charm, Vanna), Gamma Flip detection, `flow-weighted` vs `oi-convention` GEX, and `optionsAvailable: false` fallback.
- ACC-003: Unit tests verify CVD x Gamma decision matrix (Positive Gamma + Absorption = trigger, Negative Gamma + Exhaustion/Breakout = trigger, mismatched combinations = WAIT), 6-Factor Crash Risk scoring (`0..6`), and Futures-Only fallback.
- ACC-004: Charts Workbench renders FlowRead chart drawings and `FlowReadHud` for crypto pairs and persists `OrderFlowSettings` toggles.
- ACC-005: SMC Terminal renders `VP` and `GEX` canvas layers, displays `FLOWREAD` tab with live 3-Step matrix, Crash Risk checklist, `"APPLY TO PLAN"`, and passes `kit verify` (tests + `tsc --noEmit`).

## Edge Cases
- Symbol has no options chain (e.g., an altcoin perp or Dhan equity): `optionsAvailable` is `false`, `gammaRegime` is `"UNAVAILABLE"`, strategy clearly labels `FUTURES_ONLY`, and Crash Risk marks options-only checks as unknown rather than false positives.
- Zero-volume or single-price bar ranges: Volume Profile safely handles zero total volume and flat price intervals without `NaN` or division by zero.
- External Binance Options or Deribit API timeout: `/api/crypto/options` returns a graceful degraded response without throwing unhandled errors to the UI.

## Dependencies
- `@nemesis-oss/pine-ts` Bar types and existing `src/lib/binance-perp-stats.ts` / `src/lib/binance-perp-feed.ts`.
- Public REST endpoints: `https://eapi.binance.com` and `https://www.deribit.com/api/v2/public`.

## Risks
- RISK-001 (medium): Public options OI lacks full dealer inventory attribution; mitigated by combining signed `eapi/v1/trades` flow weighting with transparent `oi-convention` fallback labeling.
- RISK-002 (low): External options API rate limits or transient outages; mitigated by 30s server caching and Futures-Only graceful degradation.

## Open Questions
- Q-001: Should FlowRead automatically place live orders? (resolved: false — read-only signal, plan, and simulation/paper context only)
- Q-002: Should gamma levels be synthesized from perpetual OI when options data is missing? (resolved: false — strictly separate Layer 1 and Layer 2 and fall back to `FUTURES_ONLY`)
