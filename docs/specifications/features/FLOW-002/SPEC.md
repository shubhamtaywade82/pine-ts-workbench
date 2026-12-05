# FLOW-002: Dynamic Chart-Anchored FlowRead Callout Tooltip with Leader Line

## Overview
Replaces the static top-right `FlowReadHud` overlay on Charts Workbench (`/`) with a dynamic, responsive callout tooltip anchored to the active FlowRead chart location (`location.nearLevel`, absorption/exhaustion trigger bar, or planned entry) and connected via an SVG leader line pointing directly to the chart coordinate without obscuring candles or corner panels.

## Problem
The current `FlowReadHud` is fixed at `right-16 top-8` in `ChartCell`, blocking top-right candles, the Wall Monitor panel, and other chart chrome regardless of where price or the active FlowRead level sits on screen.

## Scope
### In Scope
- Pure anchor resolution (`resolveFlowReadAnchor`) picking the target `(timeMs, price, label)` from `FlowReadSnapshot` and chart bars.
- Pure callout layout engine (`computeCalloutLayout`) that positions the tooltip box in open chart space around the anchored location (preferring right-offset whitespace off the candles, or vertically offset above/below when zoomed/scrolled, clamped within main pane bounds) and returns elbow SVG leader-line coordinates.
- Responsive coordinate projection in `ChartWorkbench` tracking visible time range changes, price scale width, pane height, and container resizes.
- Updated `FlowReadHud` rendering a compact pill by default (expandable on click/hover) with an SVG pointer line and anchor dot pointing to `(anchorX, anchorY)` inside `ChartWorkbench`.

### Out of Scope
- Modifying `OptionHud` for DhanHQ Indian options.
- Modifying SMC Terminal's sidebar `FLOW` tab.

## Actors
- Crypto Trader: Inspects FlowRead Context, Location, Options GEX, and Crash Risk directly next to the active level on the chart without losing sight of candles.
- ChartWorkbench: Projects `(timeMs, price)` to pane pixel coordinates and keeps the callout synchronized during pan, zoom, and resize.

## Functional Requirements
- REQ-001: `resolveFlowReadAnchor` shall select the active FlowRead location price (`location.nearLevel?.price ?? plan?.entry ?? snapshot.price`) and bar timestamp (recent absorption/exhaustion mark bar or latest bar).
- REQ-002: `computeCalloutLayout` shall position the callout card away from the candle body (using right-margin whitespace when available, otherwise offsetting above/below the anchor) and clamp within pane bounds.
- REQ-003: `computeCalloutLayout` shall return elbow leader-line polyline points connecting the nearest card edge to the exact `(anchorX, anchorY)` target coordinate.
- REQ-004: `FlowReadHud` shall render compactly by default and expand/collapse cleanly without clipping outside the chart pane.

## Non-Functional Requirements
- NFR-001: Functions <= 30 lines, files <= 300 lines, strict TypeScript without `any`.
- NFR-002: Layout geometry lives in a pure, unit-tested module (`src/lib/flowread-callout.ts`).

## Acceptance Criteria
- ACC-001: Unit tests verify anchor selection (recent flow mark vs latest bar, nearLevel vs fallback price) and non-blocking callout placement + leader-line coordinates across right-margin, mid-chart, edge-clamped, and off-screen scenarios.
- ACC-002: `ChartWorkbench` projects live anchor coordinates on pan/zoom/resize and renders `FlowReadHud` with its SVG leader line without blocking the static top-right corner.
- ACC-003: `kit verify` (tests + `tsc --noEmit`) and `eslint` pass cleanly.

## Edge Cases
- Anchor bar or price scrolled outside the visible viewport (`anchorX === null || anchorY === null`): gracefully omits the off-screen pointer line and docks a minimal compact chip at bottom-left without covering the top-right corner.
- Multi-pane charts (sub-panes like RSI/MACD below main pane): clamps `cardY` to the main price pane height (`paneHeights[0]`), never overlapping sub-panes.

## Dependencies
- `lightweight-charts` `timeToCoordinate`, `priceToCoordinate`, and `subscribeVisibleLogicalRangeChange`.
- Existing `FlowReadSnapshot` (`src/lib/flowread-engine.ts`).

## Risks
- RISK-001 (low): Rapid scroll/zoom updates triggering unnecessary React re-renders; mitigated by rounding pixel coordinates and updating only when coordinates change by >= 1px.

## Open Questions
- Q-001: Should the callout default to compact pill and expand on click/hover? (resolved: true — compact pill by default, click to pin/expand, hover peek optional)
