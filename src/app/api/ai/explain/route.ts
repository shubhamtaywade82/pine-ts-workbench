import { NextResponse } from "next/server";
import { DEFAULT_EXPLAIN_MODEL, buildExplainMessages, chatChunk, encodeStreamEvent, snapshotProblem } from "@/lib/ai-explain";

const OLLAMA_URL = process.env.OLLAMA_BASE_URL || "http://localhost:11434";
const FIRST_BYTE_TIMEOUT_MS = 60_000;

// A hard ceiling on output tokens: the read is meant to be about 150 words, and a runaway answer costs real money on cloud models.
const MAX_OUTPUT_TOKENS = 400;

/** Local models by default: ":cloud" models send the snapshot off this machine, so they are listed only when asked for with ?cloud=1. */
export async function GET(request: Request) {
  const includeCloud = new URL(request.url).searchParams.get("cloud") === "1";
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(5000) });
    const body = (await res.json()) as { models?: { name: string }[] };
    const models = (body.models ?? []).map((m) => m.name).filter((n) => !n.includes("embed") && (includeCloud || !n.endsWith(":cloud")));
    return NextResponse.json({ models, defaultModel: models.includes(DEFAULT_EXPLAIN_MODEL) ? DEFAULT_EXPLAIN_MODEL : models[0] });
  } catch {
    return NextResponse.json({ error: `Ollama is not reachable at ${OLLAMA_URL}.` }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  const problem = snapshotProblem(body);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  const { snapshot, model } = body as { snapshot: unknown; model?: unknown };
  const modelName = typeof model === "string" && model.length < 80 ? model : DEFAULT_EXPLAIN_MODEL;

  let upstream: Response;
  try {
    upstream = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      // think:false skips the model's hidden reasoning pass: far faster, and the answer is a short summary of given numbers.
      body: JSON.stringify({ model: modelName, messages: buildExplainMessages(snapshot), stream: true, think: false, options: { temperature: 0.2, num_predict: MAX_OUTPUT_TOKENS } }),
      signal: AbortSignal.timeout(FIRST_BYTE_TIMEOUT_MS),
    });
  } catch {
    return NextResponse.json({ error: `Ollama is not reachable at ${OLLAMA_URL}.` }, { status: 503 });
  }
  if (!upstream.ok || !upstream.body) {
    return NextResponse.json({ error: `Ollama returned ${upstream.status} for model ${modelName}.` }, { status: 502 });
  }

  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let pending = "";
  const toText = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      pending += decoder.decode(chunk, { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        const chunk = chatChunk(line);
        if (chunk.text || chunk.usage) controller.enqueue(encoder.encode(encodeStreamEvent(chunk)));
      }
    },
  });
  return new Response(upstream.body.pipeThrough(toText), { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
}
