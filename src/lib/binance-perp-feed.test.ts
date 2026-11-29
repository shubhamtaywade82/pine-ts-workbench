import { describe, expect, test } from "bun:test";
import { parsePerpStreamMessage } from "./binance-perp-feed";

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
