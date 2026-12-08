import { useEffect, useState } from "react";
import CgCredit from "./CgCredit";
import TimeFilter, { EmptyRange } from "./TimeFilter";
import { useCleared } from "../lib/cleared";
import { keepName } from "../lib/i18n";
import { api, useStore } from "../lib/store";
import { ago, pct, signed, tone } from "../lib/format";

function Equity({ pts }: { pts: { t: number; eq: number }[] }) {
  if (pts.length < 2) return <div className="faint" style={{ fontSize: 11.5 }}>Not enough signals for a curve.</div>;
  const lo = Math.min(0, ...pts.map((p) => p.eq)), hi = Math.max(0, ...pts.map((p) => p.eq));
  const W = 600, H = 140;
  const x = (i: number) => (i / (pts.length - 1)) * W;
  const y = (v: number) => H - ((v - lo) / (hi - lo || 1)) * H;
  const d = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.eq).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: 150 }} preserveAspectRatio="none">
      <line x1="0" x2={W} y1={y(0)} y2={y(0)} stroke="#252d3a" strokeDasharray="3 4" />
      <path d={d} fill="none" stroke={pts.at(-1)!.eq >= 0 ? "var(--up)" : "var(--down)"} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export default function TrackRecordView() {
  const [perf, setPerf] = useState<any>(null);
  const [signals, setSignals] = useState<any[]>([]);
  const since = useCleared((x) => x.at.record);
  const shownSignals = signals.filter((x) => x.createdAt > since);
  const [audit, setAudit] = useState<any>(null);
  const [bt, setBt] = useState<any>(null);
  const [btBusy, setBtBusy] = useState(false);
  const signal = useStore((s) => s.signal);
  const loadSignal = useStore((s) => s.loadSignal);
  const notify = useStore((s) => s.notify);
  const openSource = useStore((s) => s.openSource);
  const load = () => {
    api("/api/performance").then(setPerf);
    api("/api/signals").then((l: any[]) => (l.forEach((x) => keepName(x.symbol, x.name)), setSignals(l)));
    api("/api/audit/verify").then(setAudit);
  };
  useEffect(load, []);
  const evaluate = async () => {
    const r = await api("/api/evaluate", { method: "POST" });
    notify(`Auditor scored ${r.evaluated} due horizon(s)`);
    load();
  };
  const runBt = async () => {
    if (!signal) return notify("Analyse a token first, the backtest replays its pool");
    setBtBusy(true);
    try {
      setBt(await api(`/api/backtest/${signal.target.pool}`));
    } catch (e: any) {
      notify(e.message);
    } finally {
      setBtBusy(false);
    }
  };
  const hz = perf?.byHorizon ?? {};
  return (
    <div className="grid" style={{ gap: 16 }}>
      <div>
        <h1 className="page-title">Track record</h1>
        <p className="page-sub">Every signal is re-scored against the pool's real price path at 1 hour, 4 hours, 24 hours and 7 days. Outcomes update how much the arbiter trusts each agent. Nothing here is simulated except the clearly labelled backtest. <CgCredit label="Price paths by" /></p>
      </div>
      <div className="grid g4">
        {["1h", "4h", "24h", "168h"].map((h) => {
          const b = hz[h];
          return (
            <div key={h} className="panel">
              <div className="stat">
                <span className="l">After {h === "168h" ? "7 days" : h === "24h" ? "24 hours" : h === "4h" ? "4 hours" : "1 hour"}</span>
                <span className="v">{b ? `${((b.hits / b.n) * 100).toFixed(0)}% right` : "n/a"}</span>
                <span className="muted" style={{ fontSize: 11.5 }}>{b ? `${b.hits} of ${b.n} calls right · average move ${pct(b.avgRet)} in the called direction` : "no scored outcomes yet"}</span>
              </div>
            </div>
          );
        })}
      </div>
      <div className="grid g2">
        <div className="panel">
          <div className="panel-h">
            <h3>Self evaluation loop</h3>
            <span className="sub">every signal is re-scored against the pool's real price path at 1h · 4h · 24h · 7d</span>
            <div className="right">
              <button className="btn sm" onClick={evaluate}>Score due now</button>
            </div>
          </div>
          <div className="panel-b">
            <dl className="kv">
              <dt>Signals recorded</dt>
              <dd className="num">{perf?.totals?.n ?? 0}</dd>
              <dt>Actionable / rejected</dt>
              <dd className="num">{perf?.totals?.actionable ?? 0} / {perf?.totals?.rejected ?? 0}</dd>
              <dt>Horizons pending</dt>
              <dd className="num">{perf?.pending ?? 0}</dd>
              <dt>Audit log</dt>
              <dd>
                {audit ? <span className={`badge ${audit.ok ? "ok" : "bad"}`}>{audit.ok ? `Tamper proof, ${audit.rows} entries verified` : `Altered at entry ${audit.brokenAt}`}</span> : "…"}
              </dd>
            </dl>
            <div className="divider" />
            <div className="eyebrow" style={{ marginBottom: 6 }}>Calibration (24h), is "70% confident" right 70% of the time?</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(5,1fr)", gap: 6, alignItems: "end", height: 90 }}>
              {(perf?.calibration ?? []).map((b: any) => (
                <div key={b.lo} style={{ display: "grid", gap: 4, justifyItems: "center" }}>
                  <div style={{ width: "100%", height: 70, position: "relative", background: "var(--surface-2)", borderRadius: 4 }}>
                    <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: `${((b.lo + b.hi) / 2) * 100}%`, borderTop: "1px dashed #3a4352" }} />
                    {b.hitRate !== null && <div style={{ position: "absolute", bottom: 0, left: "25%", right: "25%", height: `${b.hitRate * 100}%`, background: "var(--accent)", borderRadius: "3px 3px 0 0", opacity: 0.85 }} />}
                  </div>
                  <span className="num faint" style={{ fontSize: 10 }}>{(b.lo * 100).toFixed(0)} to {(b.hi * 100).toFixed(0)}%</span>
                </div>
              ))}
            </div>
            <div className="divider" />
            <div className="eyebrow" style={{ marginBottom: 6 }}>How much the arbiter trusts each agent, learned from outcomes</div>
            {(perf?.weights ?? []).filter((w: any) => w.regime === "all").length ? (
              <div style={{ display: "grid", gap: 4 }}>
                {perf.weights.filter((w: any) => w.regime === "all").map((w: any) => {
                  const mean = (w.hits + 1) / (w.hits + w.misses + 2);
                  return (
                    <div key={w.family} style={{ display: "grid", gridTemplateColumns: "80px 1fr 90px", gap: 8, fontSize: 12, alignItems: "center" }}>
                      <span>{w.family}</span>
                      <div className="bar"><i style={{ left: 0, width: `${mean * 100}%`, background: mean >= 0.5 ? "var(--up)" : "var(--down)" }} /></div>
                      <span className="num muted" style={{ textAlign: "right" }}>{(mean * 100).toFixed(0)}% · {w.hits}/{w.hits + w.misses}</span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="faint" style={{ fontSize: 11.5 }}>Every agent starts at equal trust and earns more or less as 24h outcomes are scored.</div>
            )}
          </div>
        </div>
        <div className="panel">
          <div className="panel-h">
            <h3>Point in time backtest</h3>
            <span className="sub">{signal ? `${signal.target.symbol} · hourly chart · chart reading only` : "analyse a token first"}</span>
            <div className="right">
              <button className="btn sm" onClick={runBt} disabled={btBusy || !signal}>{btBusy ? "Replaying…" : "Run replay"}</button>
            </div>
          </div>
          <div className="panel-b">
            {bt?.ok === false && <div className="muted">{bt.error}</div>}
            {bt?.ok && (
              <>
                <div className="badge amber" style={{ marginBottom: 10 }}>{bt.label}</div>
                <div className="grid g4" style={{ gap: 8 }}>
                  <div><div className="muted" style={{ fontSize: 10.5 }}>signals</div><div className="num">{bt.h24.n}</div></div>
                  <div><div className="muted" style={{ fontSize: 10.5 }}>24h hit rate</div><div className="num">{bt.h24.hitRate !== null ? `${(bt.h24.hitRate * 100).toFixed(0)}%` : "n/a"}</div></div>
                  <div><div className="muted" style={{ fontSize: 10.5 }}>avg 24h move</div><div className={`num ${tone(bt.h24.avgSignedPct)}`}>{pct(bt.h24.avgSignedPct)}</div></div>
                  <div><div className="muted" style={{ fontSize: 10.5 }}>buy & hold</div><div className={`num ${tone(bt.buyHoldPct)}`}>{pct(bt.buyHoldPct)}</div></div>
                </div>
                <div className="divider" />
                <Equity pts={bt.equity} />
                <div className="faint" style={{ fontSize: 11 }}>
                  running total of each chart call's 24h result ·{" "}
                  <span className="ev" onClick={() => openSource(bt.sourceId)}>price history source</span>
                </div>
              </>
            )}
            {!bt && <div className="faint" style={{ fontSize: 11.5 }}>Replays the chart reader hour by hour over this token's history, without peeking ahead, then measures what happened next. Clearly labelled as a backtest, it is not the live track record.</div>}
          </div>
        </div>
      </div>
      <div className="panel">
        <div className="panel-h">
          <h3>Signal history</h3>
          <span className="sub">{shownSignals.length} of {signals.length} signals · click to open</span>
          <div className="right"><TimeFilter board="record" /></div>
        </div>
        <div className="panel-b tight hscroll" style={{ maxHeight: 420, overflowY: "auto" }}>
          <table className="t" style={{ minWidth: 760 }}>
            <thead>
              <tr>
                <th>when</th>
                <th>token</th>
                <th>verdict</th>
                <th className="r">score</th>
                <th className="r">confidence</th>
                <th>market</th>
                <th className="r">After 1h</th>
                <th className="r">After 4h</th>
                <th className="r">After 24h</th>
                <th className="r">After 7 days</th>
              </tr>
            </thead>
            <tbody>
              {shownSignals.map((s) => (
                <tr key={s.id} className="click" onClick={() => loadSignal(s.id, true)}>
                  <td className="muted">{ago(s.createdAt)}</td>
                  <td><b style={{ fontWeight: 600 }}>{s.symbol}</b></td>
                  <td><span className={`badge ${s.verdict === "ACTIONABLE" ? "ok" : s.verdict === "REJECTED" ? "bad" : "amber"}` + " caps"}>{s.verdict === "ACTIONABLE" ? "Actionable" : s.verdict === "REJECTED" ? "Rejected" : "Watch"}</span></td>
                  <td className={`r num ${tone(s.score)}`}>{signed(s.score)}</td>
                  <td className="r num">{(s.confidence * 100).toFixed(0)}%</td>
                  <td className="muted">{({ compressed: "quiet", normal: "normal", expanded: "volatile" } as Record<string, string>)[s.regime] ?? "n/a"}</td>
                  {s.evaluations.map((e: any) => (
                    <td key={e.horizonHours} className={`r num ${e.outcome === "hit" ? "up" : e.outcome === "miss" ? "down" : ""}`} title={e.outcome ?? `due ${new Date(e.dueAt).toLocaleString()}`}>
                      {e.returnPct !== null ? pct(e.returnPct, 1) : <span className="faint">…</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {!signals.length && <div className="empty">No signals yet.</div>}
        </div>
      </div>
    </div>
  );
}
