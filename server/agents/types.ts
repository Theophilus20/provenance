import type { Evidence } from "../lineage.ts";
import { agentContext, bus, type AgentId } from "../bus.ts";

export type Family = "trend" | "momentum" | "structure" | "flow" | "liquidity" | "holders" | "security" | "narrative" | "relative";

export interface RiskFlag {
  code: string;
  severity: "block" | "warn" | "info";
  message: string;
  evidence: string[]; // evidence ids
}

export interface AgentReport<D = unknown> {
  agent: AgentId;
  ok: boolean;
  ms: number;
  summary: string;
  evidence: Evidence[];
  scores: Partial<Record<Family, number | null>>; // -1..1, null = no data
  flags: RiskFlag[];
  gaps: string[]; // data that was requested but unavailable, surfaced, never back-filled
  details: D;
}

export async function runAgent<D>(agent: AgentId, runId: string, label: string, fn: () => Promise<Omit<AgentReport<D>, "agent" | "ms" | "ok">>): Promise<AgentReport<D>> {
  const t0 = Date.now();
  bus.emitEvent({ agent, runId, type: "status", text: label, data: { state: "working" } });
  try {
    const r = await agentContext.run({ agent, runId }, fn);
    const ms = Date.now() - t0;
    for (const e of r.evidence) e.agent = agent;
    bus.emitEvent({ agent, runId, type: "handoff", text: r.summary, data: { state: "done", evidence: r.evidence.length, samples: r.evidence.filter((e) => e.value !== null && !String(e.display).startsWith("{")).slice(0, 5).map((e) => ({ id: e.id, label: e.label, display: e.display })), flags: r.flags, scores: r.scores, ms, gaps: r.gaps } });
    return { ...r, agent, ms, ok: true };
  } catch (e: any) {
    const ms = Date.now() - t0;
    bus.emitEvent({ agent, runId, type: "error", text: `${agent} failed: ${e?.message ?? e}`, data: { state: "error" } });
    return { agent, ms, ok: false, summary: `failed: ${e?.message ?? e}`, evidence: [], scores: {}, flags: [], gaps: [`${agent} failed: ${e?.message ?? e}`], details: {} as D };
  }
}

export const thought = (agent: AgentId, text: string, data?: unknown) => {
  const ctx = agentContext.getStore();
  bus.emitEvent({ agent, runId: ctx?.runId ?? null, type: "thought", text, data });
};

export const clamp = (x: number, a = -1, b = 1) => Math.max(a, Math.min(b, Number.isFinite(x) ? x : 0));
export const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
