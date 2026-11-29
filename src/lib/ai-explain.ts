export const MAX_SNAPSHOT_CHARS = 20_000;
export const DEFAULT_EXPLAIN_MODEL = "qwen3.5:4b";

const BASE_PROMPT = `You rewrite a trading terminal's computed chart facts as a short plain-English read. You receive a JSON snapshot whose "facts" array holds sentences already worked out from the numbers.

Rules:
- Base every statement on "facts" (and the numbers beside them). Never invent a price, level, indicator or statistic, and never do your own arithmetic about which side of price a level is on: facts already say above or below.
- Do not predict where price will go. Do not give price targets. Do not tell the user to buy or sell, and do not say a signal "supports" or "favours" a trade.
- If the facts disagree with each other, say so plainly. "No clear read" is a valid answer.
- Plain text, at most 150 words, short paragraphs. Mention every timeframe that appears in the facts.

Structure:
1. Read: one sentence on the overall bias and how strong the agreement is.
2. Agreement and conflict: which factors and timeframes agree or disagree.
3. Levels: the nearest levels above and below, with their distances.`;

const PLAN_PROMPT = `
4. Plan check: restate the reward-to-risk before and after fees, and where the stop sits (the "Stop ..." fact). Do not comment on whether to take the trade.`;

const CLOSING = `

End with exactly this line: "Commentary on the terminal's own numbers, not advice."`;

export interface ExplainMessage {
  role: "system" | "user";
  content: string;
}

export function buildExplainMessages(snapshot: unknown): ExplainMessage[] {
  // The plan step is only offered when a plan exists; a small model told about it will otherwise invent one.
  const hasPlan = typeof snapshot === "object" && snapshot !== null && "plan" in snapshot && Boolean((snapshot as { plan?: unknown }).plan);
  return [
    { role: "system", content: BASE_PROMPT + (hasPlan ? PLAN_PROMPT : "") + CLOSING },
    { role: "user", content: `Snapshot:\n${JSON.stringify(snapshot, null, 1)}\n\nExplain the current context.` },
  ];
}

/** Returns an error message when the body cannot be a snapshot from the terminal, otherwise undefined. */
export function snapshotProblem(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null) return "Body must be an object.";
  const snapshot = (body as { snapshot?: unknown }).snapshot;
  if (typeof snapshot !== "object" || snapshot === null) return "Missing snapshot.";
  const symbol = (snapshot as { symbol?: unknown }).symbol;
  if (typeof symbol !== "string" || !/^[A-Z0-9]{3,20}(\.P)?$/.test(symbol)) return "Snapshot symbol is invalid.";
  if (JSON.stringify(snapshot).length > MAX_SNAPSHOT_CHARS) return "Snapshot is too large.";
  return undefined;
}

export interface ExplainUsage {
  model: string;
  promptTokens: number;
  completionTokens: number;
}

export interface ExplainChunk {
  text: string;
  usage?: ExplainUsage;
}

/** Text and, on the final line, token counts from one line of Ollama's streaming chat output. */
export function chatChunk(line: string): ExplainChunk {
  try {
    const parsed = JSON.parse(line) as { model?: string; done?: boolean; message?: { content?: unknown }; prompt_eval_count?: number; eval_count?: number };
    const text = typeof parsed.message?.content === "string" ? parsed.message.content : "";
    if (!parsed.done) return { text };
    return { text, usage: { model: parsed.model ?? "", promptTokens: parsed.prompt_eval_count ?? 0, completionTokens: parsed.eval_count ?? 0 } };
  } catch {
    return { text: "" };
  }
}

/** One line of the explain stream: either more text or the final usage. */
export const encodeStreamEvent = (chunk: ExplainChunk): string =>
  `${JSON.stringify(chunk.usage ? { usage: chunk.usage } : { text: chunk.text })}\n`;

/** Reads the explain stream, handing text to `onText` as it arrives, and returns the usage reported at the end. */
export async function readExplainStream(response: Response, onText: (text: string) => void): Promise<ExplainUsage | undefined> {
  const reader = response.body?.getReader();
  if (!reader) return undefined;
  const decoder = new TextDecoder();
  let pending = "";
  let usage: ExplainUsage | undefined;
  const handle = (line: string): void => {
    try {
      const event = JSON.parse(line) as { text?: string; usage?: ExplainUsage };
      if (event.text) onText(event.text);
      if (event.usage) usage = event.usage;
    } catch {
      // A torn line is dropped; the next one starts clean.
    }
  };
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    pending += decoder.decode(chunk.value, { stream: true });
    const lines = pending.split("\n");
    pending = lines.pop() ?? "";
    lines.forEach(handle);
  }
  if (pending) handle(pending);
  return usage;
}
