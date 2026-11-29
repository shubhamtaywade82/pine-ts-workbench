import { describe, expect, it } from "bun:test";
import { buildExplainMessages, chatChunk, encodeStreamEvent, readExplainStream, snapshotProblem } from "./ai-explain";

describe("AI explain helpers", () => {
  it("puts the snapshot and the rules in the prompt", () => {
    const messages = buildExplainMessages({ symbol: "SOLUSDT", price: 72 });
    expect(messages[0].content).toContain("Never invent");
    expect(messages[0].content).not.toContain("Plan check");
    expect(messages[1].content).toContain("SOLUSDT");
  });

  it("rejects bodies that cannot be a snapshot", () => {
    expect(snapshotProblem(null)).toBeDefined();
    expect(snapshotProblem({})).toBeDefined();
    expect(snapshotProblem({ snapshot: { symbol: "sol usdt; rm" } })).toBeDefined();
    expect(snapshotProblem({ snapshot: { symbol: "SOLUSDT", pad: "x".repeat(25_000) } })).toBeDefined();
    expect(snapshotProblem({ snapshot: { symbol: "SOLUSDT" } })).toBeUndefined();
    expect(snapshotProblem({ snapshot: { symbol: "SOLUSDT.P" } })).toBeUndefined();
  });

  it("reads text and the final token counts from Ollama lines", () => {
    expect(chatChunk('{"message":{"role":"assistant","content":"Hello"},"done":false}')).toEqual({ text: "Hello" });
    expect(chatChunk('{"model":"m","done":true,"prompt_eval_count":120,"eval_count":45}').usage).toEqual({ model: "m", promptTokens: 120, completionTokens: 45 });
    expect(chatChunk("not json")).toEqual({ text: "" });
  });

  it("round-trips text and usage through the stream encoding", async () => {
    const body = encodeStreamEvent({ text: "Hi " }) + encodeStreamEvent({ text: "there" }) + encodeStreamEvent({ text: "", usage: { model: "m", promptTokens: 10, completionTokens: 4 } });
    let collected = "";
    const usage = await readExplainStream(new Response(body), (t) => { collected += t; });
    expect(collected).toBe("Hi there");
    expect(usage).toEqual({ model: "m", promptTokens: 10, completionTokens: 4 });
  });

  it("offers the plan check only when the snapshot has a plan", () => {
    const withPlan = buildExplainMessages({ symbol: "SOLUSDT", plan: { side: "long" } });
    expect(withPlan[0].content).toContain("Plan check");
  });
});
