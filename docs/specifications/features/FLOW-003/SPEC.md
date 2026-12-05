# FLOW-003: Responsive Multi-Direction FlowRead Callout Positioning & Candle Clearance

## Overview
Enhances the FlowRead chart callout layout engine (`src/lib/flowread-callout.ts`) and live coordinate hook (`src/hooks/use-flowread-anchor.ts`) so the callout card maintains generous, viewport-responsive distance away from the forming candle and automatically selects the clearest position among `right`, `top-right`, `bottom-right`, `top`, `bottom`, `top-left`, and `bottom-left` without pinning to corners or overlapping candles.

## Problem
The initial `FLOW-002` layout used a small fixed offset (`28px`) and only checked right-margin vs vertical fallback, placing the callout card too close to the forming candle and failing to adapt across `top`, `right`, `bottom`, `top-right`, and `bottom-right` directions as the chart pans, zooms, or resizes.

## Scope
### In Scope
- Dynamic viewport-scaled standoff distances (`gapX`, `gapY`) and minimum candle clearance (`MIN_CANDLE_CLEARANCE_PX`).
- Candle exclusion zone (`candleGuard`) computed from the forming candle's pixel coordinates (`x`, `topY`, `bottomY`) in `useFlowReadAnchor`.
- Multi-candidate placement scoring across `right`, `top-right`, `bottom-right`, `top`, `bottom`, `top-left`, and `bottom-left`, automatically picking the candidate with zero candle overlap, minimal edge clamping, and balanced distance from the anchor (never pinned to a corner).
- Updated leader-line routing from the chosen card edge/corner to `(anchorX, anchorY)`.

### Out of Scope
- Changing FlowRead strategy rules, Volume Profile math, or Options Greeks.
- Modifying SMC Terminal.

## Actors
- Crypto Trader: Views the FlowRead tooltip clearly separated from the forming candle across all zoom levels and pane sizes.

## Functional Requirements
- REQ-001: `computeCalloutLayout` shall scale standoff offsets (`gapX`, `gapY`) proportionally to pane dimensions within bounded min/max limits so the tooltip stands clearly away from the forming candle.
- REQ-002: `computeCalloutLayout` shall evaluate candidate placements (`right`, `top-right`, `bottom-right`, `top`, `bottom`, `top-left`, `bottom-left`) and select the best non-overlapping position around the anchor.
- REQ-003: When `candleGuard` is provided, candidates overlapping or within minimum clearance of the forming candle shall be penalized so the card avoids candles.
- REQ-004: `useFlowReadAnchor` shall project the forming candle's `(x, high, low)` bounds into `candleGuard` and expose the chosen placement direction.

## Non-Functional Requirements
- NFR-001: Functions <= 30 lines, files <= 300 lines, strict TypeScript with no `any`.

## Acceptance Criteria
- ACC-001: Unit tests verify standoff distance >= 44px from the forming candle, automatic selection across `right`, `top-right`, `bottom-right`, `top`, and `bottom` depending on pane space, and zero candle overlap.
- ACC-002: `useFlowReadAnchor` passes live `candleGuard` bounds and `kit verify` + `eslint` pass cleanly.

## Edge Cases
- Small pane or zoomed-in chart where few directions fit cleanly: falls back to the candidate with least overlap and clamps cleanly inside `[leftScaleWidth + margin, paneWidth - rightScaleWidth - cardW - margin]`.

## Dependencies
- `FLOW-002` (`src/lib/flowread-callout.ts`, `src/hooks/use-flowread-anchor.ts`).

## Risks
- RISK-001 (low): Frequent direction flipping during minor price ticks; mitigated by using stable preference order (`top-right` / `bottom-right` / `right` / `top` / `bottom`) and rounding pixel coordinates.

## Open Questions
- Q-001: Should placement preference adapt to vertical half of the pane? (resolved: true — upper-half anchors favor downward/right offsets, lower-half anchors favor upward/right offsets)
