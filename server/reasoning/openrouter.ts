import { z } from "zod";
import { config } from "../config.ts";
import { agentContext, bus } from "../bus.ts";

/** Report a model call so the Situation Room and the trace show the Reasoning Core at work. */
function reportCall(t0: number, ok: boolean, kind: string) {
  const ctx = agentContext.getStore();
  bus.emitEvent({ agent: ctx?.agent ?? "system", runId: ctx?.runId ?? null, type: "call", text: `reasoning: ${kind}`, provider: "openrouter", endpoint: `/reasoning/${kind}`, latencyMs: Math.round(performance.now() - t0), data: { ok } });
}

/**
 * OpenRouter client (OpenAI-compatible chat completions).
 * The model is chosen by the user, OPENROUTER_MODEL sets the default and the UI
 * can switch it live from OpenRouter's model catalogue.
 */

const BASE = "https://openrouter.ai/api/v1";

export interface ORModel {
  id: string;
  name: string;
  context_length: number | null;
  prompt_usd_per_m: number | null;
  completion_usd_per_m: number | null;
  tools: boolean;
  structured: boolean;
  reasoning: boolean;
}

let currentModel = config.llm.model;
export const llmState = {
  get enabled() {
    return Boolean(config.llm.apiKey && currentModel);
  },
  get hasKey() {
    return Boolean(config.llm.apiKey);
  },
  get model() {
    return currentModel;
  },
  calls: 0,
  promptTokens: 0,
  completionTokens: 0,
  lastError: null as string | null,
};

export function setModel(id: string) {
  currentModel = id.trim();
}

let modelCache: { at: number; list: ORModel[] } | null = null;
export async function listModels(): Promise<ORModel[]> {
  if (modelCache && Date.now() - modelCache.at < 3_600_000) return modelCache.list;
  const res = await fetch(`${BASE}/models`, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`OpenRouter models: HTTP ${res.status}`);
  const body: any = await res.json();
  const list: ORModel[] = (body?.data ?? []).map((m: any) => {
    const sp: string[] = m.supported_parameters ?? [];
    const pp = Number(m.pricing?.prompt), cp = Number(m.pricing?.completion);
    return {
      id: m.id,
      name: m.name ?? m.id,
      context_length: m.context_length ?? null,
      prompt_usd_per_m: Number.isFinite(pp) ? pp * 1e6 : null,
      completion_usd_per_m: Number.isFinite(cp) ? cp * 1e6 : null,
      tools: sp.includes("tools"),
      structured: sp.includes("structured_outputs"),
      reasoning: sp.includes("reasoning") || sp.includes("include_reasoning"),
    };
  });
  modelCache = { at: Date.now(), list };
  return list;
}

async function modelCaps(id: string) {
  try {
    const m = (await listModels()).find((x) => x.id === id);
    return { tools: m?.tools ?? true, structured: m?.structured ?? false, reasoning: m?.reasoning ?? false };
  } catch {
    return { tools: true, structured: false, reasoning: false };
  }
}

export type ORMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ORToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };
export interface ORToolCall { id: string; type: "function"; function: { name: string; arguments: string } }
export interface ORTool { type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } }

function headers() {
  return {
    authorization: `Bearer ${config.llm.apiKey}`,
    "content-type": "application/json",
    "x-title": "Provenance",
  };
}

export class LLMError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function complete(body: Record<string, unknown>, timeoutMs = 120_000): Promise<{ message: any; finish: string; model: string }> {
  if (!llmState.enabled) throw new LLMError(0, "OpenRouter is not configured (OPENROUTER_API_KEY + model)");
  const t0 = performance.now();
  const res = await fetch(`${BASE}/chat/completions`, { method: "POST", headers: headers(), body: JSON.stringify({ model: currentModel, ...body }), signal: AbortSignal.timeout(timeoutMs) });
  const json: any = await res.json().catch(() => null);
  llmState.calls++;
  reportCall(t0, res.ok && !json?.error, (body as any).response_format ? "structured" : "completion");
  if (!res.ok || json?.error) {
    const msg = json?.error?.message ?? `HTTP ${res.status}`;
    llmState.lastError = msg;
    throw new LLMError(res.status, msg);
  }
  llmState.promptTokens += json?.usage?.prompt_tokens ?? 0;
  llmState.completionTokens += json?.usage?.completion_tokens ?? 0;
  const choice = json?.choices?.[0];
  return { message: choice?.message ?? {}, finish: choice?.finish_reason ?? "", model: json?.model ?? currentModel };
}

/** Streamed completion. Yields text deltas; resolves the assembled assistant message (incl. tool calls). */
export async function streamComplete(body: Record<string, unknown>, onText: (delta: string) => void): Promise<{ content: string; toolCalls: ORToolCall[]; finish: string; model: string }> {
  if (!llmState.enabled) throw new LLMError(0, "OpenRouter is not configured (OPENROUTER_API_KEY + model)");
  const t0 = performance.now();
  const res = await fetch(`${BASE}/chat/completions`, { method: "POST", headers: headers(), body: JSON.stringify({ model: currentModel, ...body, stream: true, usage: { include: true } }), signal: AbortSignal.timeout(180_000) });
  llmState.calls++;
  reportCall(t0, res.ok, "stream");
  if (!res.ok || !res.body) {
    const t = await res.text().catch(() => "");
    let msg = `HTTP ${res.status}`;
    try {
      msg = JSON.parse(t)?.error?.message ?? msg;
    } catch {}
    llmState.lastError = msg;
    throw new LLMError(res.status, msg);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "", content = "", finish = "", model = currentModel;
  const calls = new Map<number, ORToolCall>();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue; // ": OPENROUTER PROCESSING" keep-alives
      const data = line.slice(5).trim();
      if (data === "[DONE]") continue;
      let j: any;
      try {
        j = JSON.parse(data);
      } catch {
        continue;
      }
      if (j.error) throw new LLMError(500, j.error.message ?? "stream error");
      if (j.model) model = j.model;
      if (j.usage) {
        llmState.promptTokens += j.usage.prompt_tokens ?? 0;
        llmState.completionTokens += j.usage.completion_tokens ?? 0;
      }
      const ch = j.choices?.[0];
      if (!ch) continue;
      if (ch.finish_reason) finish = ch.finish_reason;
      const d = ch.delta ?? {};
      if (d.content) {
        content += d.content;
        onText(d.content);
      }
      for (const tc of d.tool_calls ?? []) {
        const idx = tc.index ?? 0;
        const ex = calls.get(idx) ?? { id: tc.id ?? `call_${idx}`, type: "function" as const, function: { name: "", arguments: "" } };
        if (tc.id) ex.id = tc.id;
        if (tc.function?.name) ex.function.name += tc.function.name;
        if (tc.function?.arguments) ex.function.arguments += tc.function.arguments;
        calls.set(idx, ex);
      }
    }
  }
  return { content, toolCalls: [...calls.values()], finish, model };
}

function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fenced ? fenced[1] : text;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("no JSON object in response");
  return JSON.parse(raw.slice(start, end + 1));
}

/**
 * JSON-structured completion that works across any OpenRouter model:
 * uses json_schema structured outputs when the model supports them, otherwise
 * instructs + extracts JSON, then validates with zod (one repair retry).
 */
export async function jsonComplete<T extends z.ZodTypeAny>(system: string, user: string, schema: T, name: string, effort: "low" | "medium" | "high" = "high", modelOverride?: string): Promise<{ data: z.infer<T>; model: string }> {
  const caps = await modelCaps(modelOverride || currentModel);
  const jsonSchema = z.toJSONSchema(schema, { target: "draft-7" }) as Record<string, unknown>;
  const messages: ORMessage[] = [
    { role: "system", content: caps.structured ? system : `${system}\n\nRespond with a single JSON object only, no prose, no code fences, matching this JSON Schema:\n${JSON.stringify(jsonSchema)}` },
    { role: "user", content: user },
  ];
  // deep thinking for reasoning models; the answer still has to pass schema validation
  const body: Record<string, unknown> = { messages, temperature: 0.2, max_tokens: caps.reasoning ? 16000 : 6000, ...(caps.reasoning ? { reasoning: { effort, exclude: true } } : {}) };
  if (caps.structured) body.response_format = { type: "json_schema", json_schema: { name, strict: true, schema: jsonSchema } };
  if (modelOverride) body.model = modelOverride;
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await complete(body, caps.reasoning ? (effort === "high" ? 240_000 : 90_000) : 120_000);
    const text: string = typeof r.message.content === "string" ? r.message.content : "";
    try {
      const parsed = schema.safeParse(extractJson(text));
      if (parsed.success) return { data: parsed.data, model: r.model };
      messages.push({ role: "assistant", content: text }, { role: "user", content: `That JSON failed validation: ${parsed.error.message.slice(0, 800)}. Return the corrected JSON object only.` });
    } catch (e: any) {
      messages.push({ role: "assistant", content: text }, { role: "user", content: `I could not parse JSON (${e.message}). Return one valid JSON object only.` });
    }
  }
  throw new Error(`model ${currentModel} did not return valid JSON for ${name}`);
}
