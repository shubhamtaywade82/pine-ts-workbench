import { describe, expect, it } from "bun:test";
import { formatTerminalAlert, sendTelegramPayload, type TerminalAlert } from "./terminal-telegram";

const alert: TerminalAlert = {
  kind: "BIAS FLIP", dir: 1, symbol: "SOLUSDT", timeframe: "5m", price: "72.04", bias: "BULLISH 3/4",
  timeframes: "1m range · 5m bull · 15m bull", record: "12 resolved · 33% won vs 31% base · -9 bps (learning)", alsoFired: ["ABS long"],
};

describe("terminal Telegram alert", () => {
  it("builds native entities for the headline, labels and values", () => {
    const { text, entities } = formatTerminalAlert(alert);
    expect(text).toContain("🟢 BIAS FLIP ▲ · SOLUSDT · 5m");
    expect(text).toContain("Also on this bar: ABS long");
    expect(text).toContain("not advice");
    const slice = (e: { offset: number; length: number }): string => text.slice(e.offset, e.offset + e.length);
    expect(entities.filter((e) => e.type === "code").map(slice)).toContain("SOLUSDT");
    expect(entities.filter((e) => e.type === "bold").map(slice)).toContain("BIAS FLIP ▲");
  });

  it("keeps a model read full of markup characters as plain quoted text", () => {
    const read = "Bias is _bullish_ with *strong* flow <b>x</b> [link](http://x) & more";
    const { text, entities } = formatTerminalAlert({ ...alert, read });
    expect(text).toContain(read);
    const quoted = entities.find((e) => e.type === "blockquote")!;
    expect(text.slice(quoted.offset, quoted.offset + quoted.length)).toBe(read);
  });

  it("cuts a very long read so the message stays under Telegram's limit", () => {
    const { text } = formatTerminalAlert({ ...alert, read: "word ".repeat(2000) });
    expect(text.length).toBeLessThan(2000);
    expect(text).toContain("…");
  });

  it("marks shorts red", () => {
    expect(formatTerminalAlert({ ...alert, dir: -1 }).text.startsWith("🔴")).toBe(true);
  });

  it("sends entities, not a parse mode, to the right chat", async () => {
    let sent: { url: string; body: Record<string, unknown> } | undefined;
    const fakeFetch = (async (url: string, init: RequestInit) => {
      sent = { url, body: JSON.parse(String(init.body)) as Record<string, unknown> };
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const result = await sendTelegramPayload({ botToken: "T", chatId: "42" }, formatTerminalAlert(alert), fakeFetch);
    expect(result.status).toBe("delivered");
    expect(sent?.url).toBe("https://api.telegram.org/botT/sendMessage");
    expect(sent?.body.chat_id).toBe("42");
    expect(sent?.body.entities).toBeDefined();
    expect(sent?.body.parse_mode).toBeUndefined();
  });

  it("reports failures and missing credentials without throwing", async () => {
    const payload = formatTerminalAlert(alert);
    expect((await sendTelegramPayload({ botToken: "", chatId: "" }, payload)).status).toBe("skipped");
    const bad = (async () => new Response("no", { status: 400 })) as unknown as typeof fetch;
    expect((await sendTelegramPayload({ botToken: "T", chatId: "1" }, payload, bad)).message).toBe("Telegram 400");
    const down = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    expect((await sendTelegramPayload({ botToken: "T", chatId: "1" }, payload, down)).message).toBe("offline");
  });
});
