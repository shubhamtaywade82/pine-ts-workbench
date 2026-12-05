"use client";

import { useEffect, useState, type RefObject } from "react";
import type { IChartApi, ISeriesApi, SeriesType, Time } from "lightweight-charts";
import type { Bar } from "@nemesis-oss/pine-ts";
import { computeCalloutLayout, resolveFlowReadAnchor, type CalloutLayout, type CandleGuard } from "@/lib/flowread-callout";
import type { FlowReadSnapshot } from "@/lib/flowread-engine";
import { FLOWREAD_CARD_SIZE } from "@/components/chart/flowread-hud";

/** Projects the forming candle's pixel bounding box so the FlowRead tooltip stays clear of candles. */
export function projectCandleGuard(
  bar: Bar | undefined,
  timeToX: (timeSec: Time) => number | null,
  priceToY: (price: number) => number | null,
): CandleGuard | undefined {
  if (!bar) return undefined;
  const x = timeToX(Math.floor(bar.time / 1000) as Time);
  const yHigh = priceToY(bar.high);
  const yLow = priceToY(bar.low);
  if (x === null || yHigh === null || yLow === null) return undefined;
  return { x, topY: Math.min(yHigh, yLow), bottomY: Math.max(yHigh, yLow) };
}

interface AnchorParams {
  readonly chartRef: RefObject<IChartApi | null>;
  readonly seriesRef: RefObject<ISeriesApi<SeriesType> | null>;
  readonly containerRef: RefObject<HTMLDivElement | null>;
  readonly bars: readonly Bar[];
  readonly snapshot: FlowReadSnapshot | undefined;
  readonly isExpanded: boolean;
  readonly leftScaleWidth: number;
  readonly mainPaneHeight: number | undefined;
}

export interface FlowReadOverlayState {
  readonly anchorLabel: string;
  readonly layout: CalloutLayout;
}

const sameLayout = (a: CalloutLayout, b: CalloutLayout): boolean =>
  a.showLeader === b.showLeader
  && Math.round(a.cardX) === Math.round(b.cardX)
  && Math.round(a.cardY) === Math.round(b.cardY)
  && Math.round(a.anchorX) === Math.round(b.anchorX)
  && Math.round(a.anchorY) === Math.round(b.anchorY);

/** Tracks live chart coordinates for the FlowRead anchor across pan, zoom, resize, and new bars. */
export function useFlowReadAnchor(params: AnchorParams): FlowReadOverlayState | undefined {
  const { chartRef, seriesRef, containerRef, bars, snapshot, isExpanded, leftScaleWidth, mainPaneHeight } = params;
  const [state, setState] = useState<FlowReadOverlayState | undefined>(undefined);

  useEffect(() => {
    if (!snapshot) { setState(undefined); return; }
    const anchor = resolveFlowReadAnchor(snapshot, bars);
    const chart = chartRef.current;
    const series = seriesRef.current;
    const container = containerRef.current;
    if (!anchor || !chart || !series || !container) { setState(undefined); return; }

    let raf = 0;
    const measure = () => {
      raf = 0;
      const paneWidth = container.clientWidth;
      const paneHeight = mainPaneHeight && mainPaneHeight > 40 ? mainPaneHeight : container.clientHeight;
      if (paneWidth <= 0 || paneHeight <= 0) return;
      const rightScaleWidth = leftScaleWidth > 0 ? 0 : chart.priceScale("right").width();
      const anchorX = chart.timeScale().timeToCoordinate(Math.floor(anchor.timeMs / 1000) as Time);
      const anchorY = series.priceToCoordinate(anchor.price);
      const candleGuard = projectCandleGuard(
        bars[bars.length - 1],
        (t) => chart.timeScale().timeToCoordinate(t),
        (p) => series.priceToCoordinate(p),
      );
      const size = isExpanded ? FLOWREAD_CARD_SIZE.expanded : FLOWREAD_CARD_SIZE.compact;
      const layout = computeCalloutLayout({
        anchorX,
        anchorY,
        paneWidth,
        paneHeight,
        cardWidth: size.width,
        cardHeight: size.height,
        leftScaleWidth,
        rightScaleWidth,
        candleGuard,
      });
      setState((prev) => (prev && prev.anchorLabel === anchor.label && sameLayout(prev.layout, layout) ? prev : { anchorLabel: anchor.label, layout }));
    };

    const schedule = () => { if (raf === 0) raf = requestAnimationFrame(measure); };
    measure();
    const ts = chart.timeScale();
    ts.subscribeVisibleLogicalRangeChange(schedule);
    const ro = new ResizeObserver(schedule);
    ro.observe(container);
    return () => {
      if (raf !== 0) cancelAnimationFrame(raf);
      ts.unsubscribeVisibleLogicalRangeChange(schedule);
      ro.disconnect();
    };
  }, [chartRef, seriesRef, containerRef, bars, snapshot, isExpanded, leftScaleWidth, mainPaneHeight]);

  return state;
}
