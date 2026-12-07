import { useRef, useState } from "react";
import { useStore } from "../lib/store";
import { AGENT_META, PROVIDER_META, clock, describeCall, type AgentId } from "../lib/format";

export function Trace({ limit = 200, runId }: { limit?: number; runId?: string | null }) {
  const events = useStore((s) => s.events);
  const [filter, setFilter] = useState<"all" | "calls" | "reasoning">("all");
  const box = useRef<HTMLDivElement>(null);
  const list = events
    .filter((e) => (runId ? e.runId === runId : true))
    .filter((e) => (filter === "all" ? true : filter === "calls" ? e.type === "call" : e.type !== "call"))
    .slice(-limit)
    .reverse();
  return (
    <div className="panel">
      <div className="panel-h">
        <h3>Live trace</h3>
        <span className="sub">{events.filter((e) => e.type === "call" && e.agent !== "system").length} data calls by the agents</span>
        <div className="right">
          <div className="seg">
            {(["all", "calls", "reasoning"] as const).map((f) => (
              <button key={f} className={filter === f ? "on" : ""} onClick={() => setFilter(f)}>
                {f[0].toUpperCase() + f.slice(1)}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="trace" ref={box} style={{ marginTop: 10, borderTop: "1px solid var(--line)" }}>
        {list.map((e) => {
          const meta = e.agent !== "system" ? AGENT_META[e.agent as AgentId] : null;
          const prov = e.provider ? PROVIDER_META[e.provider] : null;
          return (
            <div key={e.seq} className={`trace-row ${e.type}`}>
              <span className="tm">{clock(e.ts)}</span>
              <span className="ag" style={{ color: meta?.color ?? "var(--muted)" }}>{meta?.label ?? "System"}</span>
              <span className="tx" title={e.type === "call" ? undefined : e.text}>
                {prov && <span style={{ color: "var(--text)", fontWeight: 600, marginRight: 6 }}>{prov.label}</span>}
                {e.type === "call" ? describeCall(e.endpoint, e.provider) : e.text}
              </span>
            </div>
          );
        })}
        {!list.length && <div className="empty">No activity yet, run an analysis to watch the agents work.</div>}
      </div>
    </div>
  );
}

