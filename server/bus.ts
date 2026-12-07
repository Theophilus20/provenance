import { EventEmitter } from "node:events";

export type AgentId = "scout" | "chartist" | "sentinel" | "flow" | "narrative" | "arbiter" | "executor" | "auditor";

export interface AgentEvent {
  seq: number;
  ts: number;
  runId: string | null;
  agent: AgentId | "system";
  type: "status" | "call" | "evidence" | "thought" | "handoff" | "verdict" | "error" | "metric" | "signal" | "chart" | "tick";
  text: string;
  data?: unknown;
  /** which data source a call/evidence came from, drives the 3D packet animation */
  provider?: string;
  endpoint?: string;
  latencyMs?: number;
}

class Bus extends EventEmitter {
  seq = 0;
  history: AgentEvent[] = [];
  emitEvent(e: Omit<AgentEvent, "seq" | "ts">) {
    const ev: AgentEvent = { ...e, seq: ++this.seq, ts: Date.now() };
    if (ev.type !== "tick") {
      this.history.push(ev);
      if (this.history.length > 800) this.history.splice(0, this.history.length - 800);
    }
    this.emit("event", ev);
    return ev;
  }
}

export const bus = new Bus();
bus.setMaxListeners(200);

/** Per-call context so the data clients can attribute API calls to the agent that made them. */
import { AsyncLocalStorage } from "node:async_hooks";
export const agentContext = new AsyncLocalStorage<{ agent: AgentId; runId: string | null }>();

export function say(agent: AgentId, type: AgentEvent["type"], text: string, data?: unknown, runId?: string | null) {
  const ctx = agentContext.getStore();
  return bus.emitEvent({ agent, type, text, data, runId: runId ?? ctx?.runId ?? null });
}
