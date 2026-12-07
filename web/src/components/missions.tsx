import { useEffect, useMemo, useRef, useState } from "react";
import { keepName } from "../lib/i18n";
import { api, go, useStore } from "../lib/store";
import { AGENT_META, friendlyError, friendlyReason, ago, price, signed, tone, usd, type AgentId } from "../lib/format";

export interface Mission {
  id: string;
  text: string;
  createdAt: number;
  finishedAt: number | null;
  status: "planning" | "running" | "done" | "failed";
  plan: { type: string; targets: string[]; summary: string; planner: string } | null;
  steps: { at: number; agent: string; text: string }[];
  result: any;
  report: string | null;
  error: string | null;
  outcome?: "found" | "weak" | "empty";
}

/** This browser's own missions, refreshed quickly while anything is running. */
export function useMissions() {
  const [list, setList] = useState<Mission[]>([]);
  const events = useStore((s) => s.events);
  const lastMissionEvent = useMemo(() => events.filter((e) => e.data?.kind === "mission").at(-1)?.seq ?? 0, [events]);
  const running = list.some((m) => m.status === "planning" || m.status === "running");
  useEffect(() => {
    let alive = true;
    const load = () =>
      api<Mission[]>("/api/missions")
        .then((l) => {
          // every token a mission reports is a proper name for the translator
          for (const m of l) for (const x of [...(m.result?.items ?? []), ...(m.result?.launches ?? []), ...(m.result?.screened ?? [])]) keepName(x.symbol, x.name);
          if (alive) setList(l);
        })
        .catch(() => {});
    load();
    const iv = setInterval(load, running ? 1500 : 8000);
    return () => {
      alive = false;
      clearInterval(iv);
    };
  }, [running, lastMissionEvent]);
  return { list, setList };
}

const EXAMPLES = ["Find new launches from the last 24h", "Research BONK", "Patrol new pools under 24h with $50k liquidity", "Compare WIF and POPCAT", "Score our past signals", "Is JUP safe to buy right now?"];

export function MissionComposer({ suggestions = [], onCreated, big = false }: { suggestions?: string[]; onCreated?: (m: Mission) => void; big?: boolean }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [ph, setPh] = useState(0);
  const notify = useStore((s) => s.notify);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const iv = setInterval(() => setPh((x) => x + 1), 3200);
    return () => clearInterval(iv);
  }, []);
  const send = async (t: string) => {
    if (!t.trim() || busy) return;
    setBusy(true);
    try {
      const m = await api<Mission>("/api/missions", { method: "POST", body: JSON.stringify({ text: t }) });
      setText("");
      onCreated?.(m);
      notify("Mission dispatched. Watch the agents pick it up.");
    } catch (e: any) {
      notify(e.message);
    } finally {
      setBusy(false);
    }
  };
  const chips = [...suggestions, ...EXAMPLES].filter((v, i, a) => a.indexOf(v) === i).slice(0, 5);
  return (
    <div className={`composer ${big ? "big" : ""}`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
        className="composer-row"
      >
        <span className="composer-icon" aria-hidden>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12h12M12 6l6 6-6 6" /></svg>
        </span>
        <input ref={input} value={text} onChange={(e) => setText(e.target.value)} placeholder={`Give the agents a mission, e.g. “${EXAMPLES[ph % EXAMPLES.length]}”`} />
        <button className="btn primary" disabled={busy || !text.trim()}>{busy ? "Dispatching…" : "Dispatch"}</button>
      </form>
      <div className="composer-chips">
        {chips.map((c) => (
          <button key={c} className="chip-btn" onClick={() => send(c)} disabled={busy}>
            {c}
          </button>
        ))}
      </div>
    </div>
  );
}

const STATUS: Record<Mission["status"], { cls: string; label: string }> = {
  planning: { cls: "info", label: "Planning" },
  running: { cls: "amber", label: "In progress" },
  done: { cls: "ok", label: "Complete" },
  failed: { cls: "bad", label: "Failed" },
};

export function Stamp({ verdict, small = false }: { verdict: string; small?: boolean }) {
  const cls = verdict === "ACTIONABLE" ? "up" : verdict === "REJECTED" ? "down" : "warn";
  return <span className={`stamp ${cls} ${small ? "small" : ""}`}>{verdict === "ACTIONABLE" ? "Actionable" : verdict === "REJECTED" ? "Rejected" : "Watch"}</span>;
}

export function MissionCard({ m, expanded = false }: { m: Mission; expanded?: boolean }) {
  const [open, setOpen] = useState(expanded);
  const loadSignal = useStore((s) => s.loadSignal);
  const st = m.status === "done" && m.outcome === "empty" ? { cls: "amber", label: "Nothing found" } : m.status === "done" && m.outcome === "weak" ? { cls: "amber", label: "No strong pick" } : STATUS[m.status];
  const lastStep = m.steps.at(-1);
  const agentsInvolved = [...new Set(m.steps.map((s) => s.agent).filter((a) => a in AGENT_META))] as AgentId[];
  const r = m.result;
  return (
    <div className={`card mission ${m.status}`}>
      <div className="mission-top" onClick={() => setOpen(!open)}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="mission-text">{m.text}</div>
          <div className="muted" style={{ fontSize: 12.5, marginTop: 3 }}>
            {m.plan ? m.plan.summary : m.status === "planning" ? "Arbiter is planning the mission…" : friendlyError(m.error ?? "")}
          </div>
        </div>
        <span className={`badge ${st.cls}`}>{m.status === "running" && <span className="dot amber pulse" />}{st.label}</span>
      </div>
      <div className="mission-agents">
        {agentsInvolved.map((a) => (
          <span key={a} className="agent-pill" style={{ ["--c" as any]: AGENT_META[a].color }}>{AGENT_META[a].label}</span>
        ))}
        <span className="faint" style={{ fontSize: 12, marginLeft: "auto" }}>{ago(m.createdAt)}{m.finishedAt ? ` · ${((m.finishedAt - m.createdAt) / 1000).toFixed(0)}s` : ""}</span>
      </div>
      {m.status !== "done" && m.status !== "failed" && lastStep && (
        <div className="mission-live">
          <span className="ag" style={{ color: AGENT_META[lastStep.agent as AgentId]?.color }}>{AGENT_META[lastStep.agent as AgentId]?.label ?? "Team"}</span> {lastStep.text}
        </div>
      )}
      {m.report && <div className="mission-report">{m.report}</div>}
      {r?.kind === "research" && (
        <div className="mission-results">
          {r.items.map((x: any, i: number) =>
            x.ok ? (
              <button key={i} className="result-row" onClick={() => loadSignal(x.signalId, true)}>
                {x.image ? <img src={x.image} alt="" /> : <span className="ph" />}
                <b>{x.symbol}</b>
                <span className={`num ${tone(x.composite)}`}>{signed(x.composite)}</span>
                <span className="muted">{Math.round(x.confidence * 100)}% conf.</span>
                <Stamp verdict={x.verdict} small />
                <span className="go"><span className="go-t">Open report</span><span className="go-a">→</span></span>
              </button>
            ) : (
              <div key={i} className="result-row muted">{x.target}: {friendlyReason(x.error)}</div>
            ),
          )}
        </div>
      )}
      {r?.kind === "patrol" && (
        <div className="mission-results">
          {(r.screened ?? []).slice(0, open ? 8 : 3).map((c: any) => (
            <button key={c.pool} className="result-row" onClick={() => go("token", c.mint)}>
              {c.image ? <img src={c.image} alt="" /> : <span className="ph" />}
              <b>{c.symbol}</b>
              <span className="muted">{usd(c.liquidityUsd)} liq.</span>
              <span className={`num ${tone(c.score)}`}>{signed(c.score)}</span>
              <span className={`badge ${c.decision === "deep-dive" ? "ok" : c.decision === "reject" ? "bad" : "amber"}`}>{c.decision === "deep-dive" ? "Deep dive" : c.decision === "reject" ? "Rejected" : "Watch"}</span>
              <span className="go"><span className="go-t">Research</span><span className="go-a">→</span></span>
            </button>
          ))}
        </div>
      )}
      {r?.kind === "launches" && (r.launches ?? []).length > 0 && (
        <div className="mission-results">
          {(r.launches ?? []).slice(0, open ? 8 : 3).map((l: any) => (
            <button key={l.pool} className="result-row nowrap" onClick={() => go("token", l.mint)} title={[`${usd(l.liquidityUsd)} liquidity`, ...(l.reasons ?? []).slice(0, 3)].join(", ")}>
              {l.image ? <img src={l.image} alt="" /> : <span className="ph" />}
              <b className="sym">{String(l.symbol).replace(/^\$/, "")}</b>
              <span className={`grade g-${String(l.grade).toLowerCase()}`}>{l.grade}</span>
              <span className="num muted">{l.score}/100</span>
              <span className="muted">{l.ageHours !== null && l.ageHours !== undefined ? (l.ageHours < 1 ? `${Math.max(1, Math.round(l.ageHours * 60))}m old` : `${l.ageHours.toFixed(1)}h old`) : ""}</span>
              {l.redFlags?.length ? <span className="badge bad">{l.redFlags.length} flag{l.redFlags.length === 1 ? "" : "s"}</span> : null}
              <span className="go"><span className="go-t">Research</span><span className="go-a">→</span></span>
            </button>
          ))}
        </div>
      )}
      {r?.kind === "treasury" && (
        <div className="mission-results">
          {(r.holdings ?? []).slice(0, open ? 10 : 4).map((h: any) => (
            <div key={h.mint} className="result-row" style={{ cursor: "default" }}>
              <b>{h.symbol}</b>
              <span className="muted">{h.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}</span>
              <span className="num">{price(h.priceUsd)}</span>
              <span className="num" style={{ marginLeft: "auto" }}>{usd(h.valueUsd)}</span>
            </div>
          ))}
        </div>
      )}
      {open && m.steps.length > 0 && (
        <div className="mission-steps">
          {m.steps.slice(-14).map((s, i) => (
            <div key={i} className="step-row">
              <span className="dot" style={{ background: AGENT_META[s.agent as AgentId]?.color ?? "var(--faint)" }} />
              <b style={{ color: AGENT_META[s.agent as AgentId]?.color }}>{AGENT_META[s.agent as AgentId]?.label ?? "Team"}</b>
              <span className="muted">{s.text}</span>
            </div>
          ))}
        </div>
      )}
      <button className="mission-toggle" onClick={() => setOpen(!open)}>{open ? "Hide steps" : `Show ${m.steps.length} steps`}</button>
    </div>
  );
}
