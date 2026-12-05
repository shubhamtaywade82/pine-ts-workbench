import type { ChartDrawing } from "@/components/chart/script-drawings-primitive";
import type { FlowReadSnapshot } from "./flowread-engine";
import type { RawOhlcvBar } from "./flowread-profile";

export interface FlowReadDrawingOptions {
  readonly showVolumeProfile: boolean;
  readonly showGexLevels: boolean;
  readonly showFlowMarks: boolean;
}

const POC_COLOR = "#ffb224";
const VA_COLOR = "#3fc1ff";
const LVN_COLOR = "#8f7bff";
const CALL_WALL_COLOR = "#f23645";
const PUT_WALL_COLOR = "#089981";
const GAMMA_FLIP_COLOR = "#b388ff";
const LOOKBACK_BARS = 80;
const LOOKAHEAD_BARS = 18;
const MAX_MARKS = 8;

const barTimeOf = (bar: RawOhlcvBar | undefined): number | undefined => bar?.t ?? bar?.time;

function addHLine(
  drawings: ChartDrawing[],
  span: { from: number; to: number; labelAt: number },
  price: number,
  text: string,
  color: string,
  style: "solid" | "dashed" | "dotted",
  width: number,
): void {
  drawings.push({ kind: "shape-line", from: span.from, to: span.to, x1: span.from, x2: span.to, y1: price, y2: price, color, width, style });
  drawings.push({ kind: "label", time: span.labelAt, x: span.labelAt, y: price, text, color, position: "right", size: "small" });
}

function addVpDrawings(drawings: ChartDrawing[], snapshot: FlowReadSnapshot, span: { from: number; to: number; labelAt: number }): void {
  const vp = snapshot.sessionVp ?? snapshot.rollingVp;
  if (!vp) return;
  addHLine(drawings, span, vp.poc, `POC ${vp.poc.toFixed(2)}`, POC_COLOR, "solid", 2);
  addHLine(drawings, span, vp.vah, `VAH ${vp.vah.toFixed(2)}`, VA_COLOR, "dashed", 1);
  addHLine(drawings, span, vp.val, `VAL ${vp.val.toFixed(2)}`, VA_COLOR, "dashed", 1);
  for (const lvn of vp.lvns.slice(0, 3)) {
    addHLine(drawings, span, lvn, `LVN ${lvn.toFixed(2)}`, LVN_COLOR, "dotted", 1);
  }
}

function addGexDrawings(drawings: ChartDrawing[], snapshot: FlowReadSnapshot, span: { from: number; to: number; labelAt: number }): void {
  const opt = snapshot.options;
  if (!opt?.optionsAvailable) return;
  if (opt.callWall) addHLine(drawings, span, opt.callWall, `Call Wall ${opt.callWall}`, CALL_WALL_COLOR, "solid", 1.5);
  if (opt.putWall) addHLine(drawings, span, opt.putWall, `Put Wall ${opt.putWall}`, PUT_WALL_COLOR, "solid", 1.5);
  if (opt.gammaFlip) addHLine(drawings, span, opt.gammaFlip, `Gamma Flip ${opt.gammaFlip.toFixed(1)}`, GAMMA_FLIP_COLOR, "dotted", 1.5);
}

function addFlowMarks(drawings: ChartDrawing[], snapshot: FlowReadSnapshot, bars: readonly RawOhlcvBar[]): void {
  for (const mark of snapshot.orderFlow.marks.slice(-MAX_MARKS)) {
    const time = barTimeOf(bars[mark.idx]);
    if (time === undefined) continue;
    const isBull = mark.dir === "bull";
    const tag = mark.kind === "absorb" ? `ABS ${mark.volumeRatio.toFixed(1)}x` : "EXH";
    drawings.push({
      kind: "label",
      time,
      x: time,
      y: mark.price,
      text: tag,
      color: isBull ? PUT_WALL_COLOR : CALL_WALL_COLOR,
      position: isBull ? "below" : "above",
      size: "small",
    });
  }
}

/** Maps FlowRead Volume Profile, LVNs, Options GEX walls, and Absorption/Exhaustion marks to ChartDrawing[]. */
export function flowReadChartDrawings(
  snapshot: FlowReadSnapshot | undefined,
  bars: readonly RawOhlcvBar[],
  intervalMs: number,
  options: FlowReadDrawingOptions,
): ChartDrawing[] {
  if (!snapshot || bars.length === 0) return [];
  const startIdx = Math.max(0, bars.length - LOOKBACK_BARS);
  const from = barTimeOf(bars[startIdx]);
  const last = barTimeOf(bars[bars.length - 1]);
  if (from === undefined || last === undefined) return [];
  const span = { from, to: last + LOOKAHEAD_BARS * intervalMs, labelAt: last + intervalMs };
  const drawings: ChartDrawing[] = [];
  if (options.showVolumeProfile) addVpDrawings(drawings, snapshot, span);
  if (options.showGexLevels) addGexDrawings(drawings, snapshot, span);
  if (options.showFlowMarks) addFlowMarks(drawings, snapshot, bars);
  return drawings;
}
