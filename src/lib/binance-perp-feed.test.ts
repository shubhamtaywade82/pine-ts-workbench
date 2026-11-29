import { describe, expect, test } from "bun:test";
import { parseLiquidationMessage, parseMarkPriceMessage, parsePerpStreamMessage } from "./binance-perp-feed";

const agg = { e: "aggTrade", E: 1, s: "SOLUSDT", a: 1117596722, p: "72.1600", q: "0.34", nq: "0.34", f: 1, l: 1, T: 1795981455214, m: true };

describe("perp stream parsing", () => {
  test("reads an aggregate trade and its aggressor side", () => {
    const parsed = parsePerpStreamMessage(JSON.stringify({ stream: "solusdt@aggTrade", data: agg }));
    expect(parsed).toEqual({ kind: "trade", trade: { id: 1117596722, price: 72.16, quantity: 0.34, time: 1795981455214, aggressor: "sell" } });
  });

  test("still reads klines and pings through the shared parser", () => {
    const k = { e: "kline", k: { t: 1, o: "1", h: "2", l: "0.5", c: "1.5", v: "10", x: false, V: "6" } };
    expect(parsePerpStreamMessage(JSON.stringify({ stream: "solusdt@kline_5m", data: k }))?.kind).toBe("kline");
    expect(parsePerpStreamMessage(JSON.stringify({ ping: 7 }))).toEqual({ kind: "ping", pong: 7 });
  });

  test("rejects malformed frames", () => {
    expect(parsePerpStreamMessage("not json")).toBeNull();
    expect(parsePerpStreamMessage(JSON.stringify({ data: { ...agg, p: "-1" } }))).toBeNull();
  });
});

describe("mark price parsing", () => {
  const frame = { e: "markPriceUpdate", E: 1795981452001, s: "SOLUSDT", p: "72.16000000", ap: "72.16", P: "72.32", i: "72.18619767", r: "-0.00010000", T: 1795996800000 };

  test("reads mark, index, a negative funding rate and the next funding time", () => {
    expect(parseMarkPriceMessage(JSON.stringify({ stream: "solusdt@markPrice@1s", data: frame }))).toEqual({
      mark: 72.16, index: 72.18619767, funding: -0.0001, nextFundingTime: 1795996800000, eventTime: 1795981452001,
    });
  });

  test("rejects frames of another type or with a bad price", () => {
    expect(parseMarkPriceMessage(JSON.stringify({ data: { ...frame, e: "kline" } }))).toBeNull();
    expect(parseMarkPriceMessage(JSON.stringify({ data: { ...frame, p: "0" } }))).toBeNull();
    expect(parseMarkPriceMessage("{")).toBeNull();
  });
});

describe("liquidation parsing", () => {
  const frame = { e: "forceOrder", E: 1, o: { s: "SOLUSDT", S: "SELL", o: "LIMIT", f: "IOC", q: "12", p: "71.00", ap: "71.20", X: "FILLED", l: "12", z: "12", T: 1795990000000 } };

  test("a forced sell is a long being liquidated, a forced buy a short", () => {
    expect(parseLiquidationMessage(JSON.stringify({ data: frame }))).toEqual({ time: 1795990000000, price: 71.2, quantity: 12, side: "long" });
    expect(parseLiquidationMessage(JSON.stringify({ data: { ...frame, o: { ...frame.o, S: "BUY" } } }))?.side).toBe("short");
  });

  test("ignores other frames", () => {
    expect(parseLiquidationMessage(JSON.stringify({ data: { e: "markPriceUpdate" } }))).toBeNull();
    expect(parseLiquidationMessage(JSON.stringify({ data: { ...frame, o: { ...frame.o, z: "0" } } }))).toBeNull();
  });
});
