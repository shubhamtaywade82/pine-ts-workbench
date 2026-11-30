import { describe, expect, it } from "bun:test";
import { formatStyleAlert, sendTelegramPayload, type StyleAlert } from "./terminal-telegram";

const alert: StyleAlert = {
  style: "INTRADAY", state: "BEARISH", previous: "NONE", symbol: "SOLUSDT.P", price: "70.54", pair: "15m bearish · 1h bearish",
  timeframes: "1m range · 5m bearish · 15m bearish · 1h bearish · 4h range", signals: ["BOS short (15m)"],
};

describe("terminal Telegram alert", () => {
  it("builds native entities for the headline, labels and values", () => {
    const { text, entities } = formatStyleAlert(alert);
    expect(text).toContain("🔴 INTRADAY BEARISH ▼ · SOLUSDT.P");
    expect(text).toContain("Pair: 15m bearish · 1h bearish (was not aligned)");
    expect(text).toContain("Signals meanwhile: BOS short (15m)");
    expect(text).toContain("not advice");
    const slice = (e: { offset: number; length: number }): string => text.slice(e.offset, e.offset + e.length);
    expect(entities.filter((e) => e.type === "code").map(slice)).toContain("SOLUSDT.P");
    expect(entities.filter((e) => e.type === "bold").map(slice)).toContain("INTRADAY BEARISH ▼");
  });

  it("keeps a model read full of markup characters as plain quoted text", () => {
    const read = "Bias is _bullish_ with *strong* flow <b>x</b> [link](http://x) & more";
    const { text, entities } = formatStyleAlert({ ...alert, read });
    expect(text).toContain(read);
    const quoted = entities.find((e) => e.type === "blockquote")!;
    expect(text.slice(quoted.offset, quoted.offset + quoted.length)).toBe(read);
  });

  it("cuts a very long read so the message stays under Telegram's limit", () => {
    const { text } = formatStyleAlert({ ...alert, read: "word ".repeat(2000) });
    expect(text.length).toBeLessThan(2000);
    expect(text).toContain("…");
  });

  it("marks bullish green and a lost alignment neutral", () => {
    expect(formatStyleAlert({ ...alert, state: "BULLISH" }).text.startsWith("🟢 INTRADAY BULLISH ▲")).toBe(true);
    const ended = formatStyleAlert({ ...alert, state: "NONE", previous: "BEARISH", signals: [] }).text;
    expect(ended.startsWith("⚪ INTRADAY alignment ended")).toBe(true);
    expect(ended).toContain("(was bearish)");
    expect(ended).toContain("Signals meanwhile: none");
  });

  it("sends entities, not a parse mode, to the right chat", async () => {
    let sent: { url: string; body: Record<string, unknown> } | undefined;
    const fakeFetch = (async (url: string, init: RequestInit) => {
      sent = { url, body: JSON.parse(String(init.body)) as Record<string, unknown> };
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const result = await sendTelegramPayload({ botToken: "T", chatId: "42" }, formatStyleAlert(alert), fakeFetch);
    expect(result.status).toBe("delivered");
    expect(sent?.url).toBe("https://api.telegram.org/botT/sendMessage");
    expect(sent?.body.chat_id).toBe("42");
    expect(sent?.body.entities).toBeDefined();
    expect(sent?.body.parse_mode).toBeUndefined();
  });

  it("reports failures and missing credentials without throwing", async () => {
    const payload = formatStyleAlert(alert);
    expect((await sendTelegramPayload({ botToken: "", chatId: "" }, payload)).status).toBe("skipped");
    const bad = (async () => new Response("no", { status: 400 })) as unknown as typeof fetch;
    expect((await sendTelegramPayload({ botToken: "T", chatId: "1" }, payload, bad)).message).toBe("Telegram 400");
    const down = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    expect((await sendTelegramPayload({ botToken: "T", chatId: "1" }, payload, down)).message).toBe("offline");
  });
});
