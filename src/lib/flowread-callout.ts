/**
 * Pure anchor resolution and non-blocking callout tooltip + SVG leader-line layout math
 * for FlowRead on Charts Workbench.
 */

import type { FlowReadSnapshot } from "./flowread-engine";
import type { RawOhlcvBar } from "./flowread-profile";

export interface FlowReadAnchor {
  readonly timeMs: number;
  readonly price: number;
  readonly label: string;
}

export type CalloutPlacement =
  | "right"
  | "top-right"
  | "bottom-right"
  | "top"
  | "bottom"
  | "top-left"
  | "bottom-left"
  | "docked";

export interface CandleGuard {
  readonly x: number;
  readonly topY: number;
  readonly bottomY: number;
}

export interface CalloutLayoutInput {
  readonly anchorX: number | null;
  readonly anchorY: number | null;
  readonly paneWidth: number;
  readonly paneHeight: number;
  readonly cardWidth: number;
  readonly cardHeight: number;
  readonly leftScaleWidth: number;
  readonly rightScaleWidth: number;
  readonly candleGuard?: CandleGuard;
}

export interface CalloutLayout {
  readonly cardX: number;
  readonly cardY: number;
  readonly showLeader: boolean;
  readonly leaderPoints: string;
  readonly anchorX: number;
  readonly anchorY: number;
  readonly placement?: CalloutPlacement;
}

interface Box { left: number; top: number; right: number; bottom: number }

const MARGIN = 10;
const TOP_CLEARANCE = 28;
const CANDLE_PAD_X = 24;
const CANDLE_PAD_Y = 18;
const RECENT_MARK_BARS = 5;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const barTimeOf = (bar: RawOhlcvBar | undefined): number | undefined => bar?.t ?? bar?.time;

/** Picks the chart bar timestamp and level price that FlowRead is currently referencing. */
export function resolveFlowReadAnchor(
  snapshot: FlowReadSnapshot,
  bars: readonly RawOhlcvBar[],
): FlowReadAnchor | undefined {
  if (bars.length === 0) return undefined;
  const lastIdx = bars.length - 1;
  const recentMark = [...snapshot.orderFlow.marks].reverse().find((m) => lastIdx - m.idx <= RECENT_MARK_BARS);
  const timeMs = (recentMark ? barTimeOf(bars[recentMark.idx]) : undefined) ?? barTimeOf(bars[lastIdx]);
  if (timeMs === undefined) return undefined;
  const near = snapshot.location.nearLevel;
  const price = near?.price ?? snapshot.plan?.entry ?? snapshot.price;
  if (!Number.isFinite(price) || price <= 0) return undefined;
  return { timeMs, price, label: near ? `${near.label} ${price.toFixed(2)}` : `Spot ${price.toFixed(2)}` };
}

function overlapArea(a: Box, b: Box): number {
  const w = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const h = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return w * h;
}

function candidateCoords(
  placement: Exclude<CalloutPlacement, "docked">,
  input: CalloutLayoutInput,
  guard: Box,
  gap: { x: number; y: number },
): { x: number; y: number } {
  const { anchorX, anchorY, cardWidth, cardHeight } = input;
  const ax = anchorX!;
  const ay = anchorY!;
  switch (placement) {
    case "right": return { x: Math.max(ax + gap.x, guard.right + gap.x * 0.55), y: ay - cardHeight / 2 };
    case "top-right": return { x: Math.max(ax + gap.x * 0.85, guard.right + gap.x * 0.45), y: ay - gap.y - cardHeight };
    case "bottom-right": return { x: Math.max(ax + gap.x * 0.85, guard.right + gap.x * 0.45), y: ay + gap.y };
    case "top": return { x: ax - cardWidth / 2, y: Math.min(ay - gap.y, guard.top - gap.y * 0.5) - cardHeight };
    case "bottom": return { x: ax - cardWidth / 2, y: Math.max(ay + gap.y, guard.bottom + gap.y * 0.5) };
    case "top-left": return { x: Math.min(ax - gap.x * 0.85, guard.left - gap.x * 0.45) - cardWidth, y: ay - gap.y - cardHeight };
    case "bottom-left": return { x: Math.min(ax - gap.x * 0.85, guard.left - gap.x * 0.45) - cardWidth, y: ay + gap.y };
  }
}

function placementOrder(anchorY: number, paneHeight: number): Exclude<CalloutPlacement, "docked">[] {
  if (anchorY <= paneHeight * 0.4) return ["bottom-right", "right", "bottom", "top-right", "top", "bottom-left", "top-left"];
  if (anchorY >= paneHeight * 0.6) return ["top-right", "right", "top", "bottom-right", "bottom", "top-left", "bottom-left"];
  return ["right", "top-right", "bottom-right", "top", "bottom", "top-left", "bottom-left"];
}

function pickBestPlacement(
  input: CalloutLayoutInput,
  bounds: { minX: number; maxX: number; minY: number; maxY: number },
): { cardX: number; cardY: number; placement: CalloutPlacement } {
  const { anchorX, anchorY, paneWidth, paneHeight, cardWidth, cardHeight, candleGuard } = input;
  const ax = anchorX!;
  const ay = anchorY!;
  const gap = { x: clamp(Math.round(paneWidth * 0.08), 54, 96), y: clamp(Math.round(paneHeight * 0.09), 42, 76) };
  const guard: Box = {
    left: Math.min(ax, candleGuard?.x ?? ax) - CANDLE_PAD_X,
    right: Math.max(ax, candleGuard?.x ?? ax) + CANDLE_PAD_X,
    top: Math.min(ay, candleGuard?.topY ?? ay) - CANDLE_PAD_Y,
    bottom: Math.max(ay, candleGuard?.bottomY ?? ay) + CANDLE_PAD_Y,
  };
  let best: { cardX: number; cardY: number; placement: CalloutPlacement; cost: number } | undefined;
  placementOrder(ay, paneHeight).forEach((placement, idx) => {
    const raw = candidateCoords(placement, input, guard, gap);
    const cardX = clamp(raw.x, bounds.minX, bounds.maxX);
    const cardY = clamp(raw.y, bounds.minY, bounds.maxY);
    const box: Box = { left: cardX, top: cardY, right: cardX + cardWidth, bottom: cardY + cardHeight };
    const overlapPenalty = overlapArea(box, guard) * 100;
    const clampPenalty = (Math.abs(cardX - raw.x) + Math.abs(cardY - raw.y)) * 2;
    const cost = overlapPenalty + clampPenalty + idx * 8;
    if (!best || cost < best.cost) best = { cardX, cardY, placement, cost };
  });
  return { cardX: best!.cardX, cardY: best!.cardY, placement: best!.placement };
}

function buildLeaderPoints(
  cardX: number,
  cardY: number,
  cardWidth: number,
  cardHeight: number,
  anchorX: number,
  anchorY: number,
): string {
  const fmt = (x: number, y: number): string => `${Math.round(x)},${Math.round(y)}`;
  if (cardX >= anchorX + 6) {
    const startY = clamp(anchorY, cardY + 12, cardY + cardHeight - 12);
    return `${fmt(cardX, startY)} ${fmt((cardX + anchorX) / 2, anchorY)} ${fmt(anchorX, anchorY)}`;
  }
  if (cardX + cardWidth <= anchorX - 6) {
    const startY = clamp(anchorY, cardY + 12, cardY + cardHeight - 12);
    const rightEdge = cardX + cardWidth;
    return `${fmt(rightEdge, startY)} ${fmt((rightEdge + anchorX) / 2, anchorY)} ${fmt(anchorX, anchorY)}`;
  }
  const startX = clamp(anchorX, cardX + 16, cardX + cardWidth - 16);
  const startY = cardY + cardHeight < anchorY ? cardY + cardHeight : cardY;
  return `${fmt(startX, startY)} ${fmt(anchorX, (startY + anchorY) / 2)} ${fmt(anchorX, anchorY)}`;
}

/** Positions the FlowRead tooltip in clear space around the anchor and computes the SVG pointer line. */
export function computeCalloutLayout(input: CalloutLayoutInput): CalloutLayout {
  const { anchorX, anchorY, paneWidth, paneHeight, cardWidth, cardHeight, leftScaleWidth, rightScaleWidth } = input;
  const minX = leftScaleWidth + MARGIN;
  const maxX = Math.max(minX, paneWidth - rightScaleWidth - cardWidth - MARGIN);
  const minY = TOP_CLEARANCE;
  const maxY = Math.max(minY, paneHeight - cardHeight - MARGIN);
  const isVisible = anchorX !== null && anchorY !== null
    && anchorX >= leftScaleWidth && anchorX <= paneWidth - rightScaleWidth
    && anchorY >= 0 && anchorY <= paneHeight;
  if (!isVisible) {
    return { cardX: minX, cardY: clamp(paneHeight - cardHeight - 12, minY, maxY), showLeader: false, leaderPoints: "", anchorX: 0, anchorY: 0, placement: "docked" };
  }
  const { cardX, cardY, placement } = pickBestPlacement(input, { minX, maxX, minY, maxY });
  const leaderPoints = buildLeaderPoints(cardX, cardY, cardWidth, cardHeight, anchorX, anchorY);
  return { cardX, cardY, showLeader: true, leaderPoints, anchorX, anchorY, placement };
}
