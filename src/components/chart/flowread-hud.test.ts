import { describe, expect, it } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { evaluateFlowRead } from "@/lib/flowread-engine";
import { projectCandleGuard } from "@/hooks/use-flowread-anchor";
import { FlowReadHud } from "./flowread-hud";

describe("FlowReadHud", () => {
  it("should render SVG leader line, anchor circle, and positioned compact/expanded tooltip", () => {
    const snapshot = evaluateFlowRead({
      bars: [{ time: 1_700_000_000_000, open: 100, high: 102, low: 98, close: 101, volume: 1000 }],
      price: 101,
    });
    const layout = {
      cardX: 440,
      cardY: 180,
      showLeader: true,
      leaderPoints: "440,195 420,210 400,210",
      anchorX: 400,
      anchorY: 210,
    };

    const compactHtml = renderToStaticMarkup(
      createElement(FlowReadHud, {
        snapshot,
        anchorLabel: "POC 100.50",
        layout,
        isExpanded: false,
        onToggle: () => undefined,
        onTurnOff: () => undefined,
      }),
    );

    expect(compactHtml).toContain("<polyline");
    expect(compactHtml).toContain('points="440,195 420,210 400,210"');
    expect(compactHtml).toContain("left:440px");
    expect(compactHtml).toContain("top:180px");
    expect(compactHtml).toContain("POC 100.50");
    expect(compactHtml).not.toContain("1. Context");

    const expandedHtml = renderToStaticMarkup(
      createElement(FlowReadHud, {
        snapshot,
        anchorLabel: "POC 100.50",
        layout,
        isExpanded: true,
        onToggle: () => undefined,
        onTurnOff: () => undefined,
      }),
    );
    expect(expandedHtml).toContain("1. Context");
    expect(expandedHtml).toContain("Crash Risk:");
  });

  it("should project forming candle bounds into CandleGuard", () => {
    const guard = projectCandleGuard(
      { time: 1_700_000_000_000, open: 100, high: 105, low: 95, close: 102, volume: 500 },
      () => 520,
      (p) => (p === 105 ? 120 : 280),
    );
    expect(guard).toEqual({ x: 520, topY: 120, bottomY: 280 });
  });
});
