import { useEffect, useMemo, useState } from "react";
import CgCredit from "./CgCredit";
import TimeFilter, { EmptyRange } from "./TimeFilter";
import { useCleared } from "../lib/cleared";
import { keepName } from "../lib/i18n";
import { api, runAnalysis, useStore } from "../lib/store";
import { price, usd, pct, tone, friendlyFeed } from "../lib/format";
import HQ from "./HQ";

const GRADE_TONE: Record<string, string> = { A: "up", B: "up", C: "warn", D: "down", F: "down" };
const DEC: Record<string, { cls: string; label: string }> = { research: { cls: "ok", label: "Research" }, watch: { cls: "amber", label: "Watch" }, avoid: { cls: "bad", label: "Avoid" } };

function Check({ ok, label, value }: { ok: boolean | null; label: string; value: string }) {
  return (
    <div className="lr-check">
      <span className={`lr-dot ${ok === null ? "" : ok ? "ok" : "bad"}`} />
      <span className="muted">{label}</span>
      <b>{value}</b>
    </div>
  );
}

function LaunchCard({ l, rank }: { l: any; rank: number }) {
  const openEvidence = useStore((s) => s.openEvidence);
  const c = l.checks;
  const d = DEC[l.decision] ?? DEC.watch;
  const age = l.ageHours === null ? "n/a" : l.ageHours < 1 ? `${Math.round(l.ageHours * 60)}m` : `${l.ageHours.toFixed(1)}h`;
  return (
    <div className={`card lr-card ${l.decision}`}>
      <div className="lr-top">
        <span className="lr-rank">{rank}</span>
        {l.image ? <img src={l.image} alt="" /> : <span className="ph" />}
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>{l.symbol}</div>
          <div className="muted" style={{ fontSize: 12 }}>{l.dex} · launched {age} ago · {usd(l.liquidityUsd)} liquidity</div>
        </div>
        <div className={`lr-grade ${GRADE_TONE[l.grade]}`}>{l.grade}</div>
      </div>
      <div className="lr-score">
        <div className="bar" style={{ height: 7, flex: 1 }}><i style={{ left: 0, width: `${l.score}%`, background: l.score >= 62 ? "var(--up)" : l.score >= 40 ? "var(--warn)" : "var(--down)" }} /></div>
        <b className="num">{l.score}/100</b>
        <span className="muted" style={{ fontSize: 12 }} title="Share of the checklist that had data">{Math.round((l.coverage ?? 1) * 100)}% data</span>
        <span className={`badge ${d.cls}`}>{d.label}</span>
      </div>
      {l.redFlags.length > 0 && <div className="lr-red">{l.redFlags.map((r: string) => <span key={r}>{r}</span>)}</div>}
      <div className="lr-checks">
        <Check ok={c.mintAuthority === null ? null : !c.mintAuthority} label="Mint authority" value={c.mintAuthority === null ? "n/a" : c.mintAuthority ? "Live" : "Renounced"} />
        <Check ok={c.freezeAuthority === null ? null : !c.freezeAuthority} label="Freeze authority" value={c.freezeAuthority === null ? "n/a" : c.freezeAuthority ? "Live" : "None"} />
        <Check ok={c.honeypot === null ? null : !c.honeypot} label="Honeypot" value={c.honeypot === null ? "Untested" : c.honeypot ? (c.sellLossPct != null ? `Sell loses ${c.sellLossPct}%` : "Can't sell") : c.sellLossPct != null ? `Clear, sold back` : "Clear"} />
        <Check ok={c.gtScore === null ? null : c.gtScore >= 50} label="Trust score" value={c.gtScore === null ? "n/a" : c.gtScore.toFixed(0)} />
        <Check ok={c.holders === null ? null : c.holders > 200} label="Holders" value={c.holders === null ? "n/a" : c.holders.toLocaleString()} />
        <Check ok={c.top10Pct === null ? null : c.top10Pct <= 50} label="Top 10 hold" value={c.top10Pct === null ? "n/a" : `${c.top10Pct.toFixed(0)}%`} />
        <Check ok={c.devPct === null ? null : c.devPct <= 10} label="Dev wallet" value={c.devPct === null ? "n/a" : `${c.devPct.toFixed(1)}%`} />
        <Check ok={c.holderGrowthPct === null ? null : c.holderGrowthPct > 0} label="Holder growth" value={c.holderGrowthPct === null ? "n/a" : pct(c.holderGrowthPct, 0)} />
        <Check ok={c.buyShare1h === null ? null : c.buyShare1h >= 50} label="Buys, 1h" value={c.buyShare1h === null ? "n/a" : `${c.buyShare1h.toFixed(0)}%`} />
        <Check ok={c.buyers1h === null ? null : (c.buyers1h ?? 0) >= (c.sellers1h ?? 0)} label="Buyers / sellers" value={c.buyers1h === null ? "n/a" : `${c.buyers1h} / ${c.sellers1h}`} />
        <Check ok={c.chart ? c.chart.score > 0 : null} label="Early chart" value={c.chart ? `${c.chart.bias} (${c.chart.tf})` : "too new"} />
        <Check ok={c.socials.length ? true : false} label="Socials" value={c.socials.length ? c.socials.join(", ") : "none"} />
        {c.launchpad && <Check ok={c.launchpad.completed ?? null} label="Launchpad" value={c.launchpad.completed ? "Graduated" : `${c.launchpad.graduation?.toFixed(0) ?? "?"}% to graduate`} />}
        {c.liquidityRemovedUsd !== null && <Check ok={c.liquidityRemovedUsd < (l.liquidityUsd ?? 1) * 0.1} label="Liquidity pulled" value={usd(c.liquidityRemovedUsd)} />}
      </div>
      {l.reasons?.length > 0 && <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.5 }}>{l.reasons.slice(0, 4).join(" · ")}</div>}
      <div className="lr-foot">
        <span className="muted" style={{ fontSize: 12.5 }}>
          {price(l.priceUsd)} · 1h <span className={tone(l.change1h)}>{pct(l.change1h, 1)}</span> · found in {l.foundIn.map(friendlyFeed).join(", ")}
        </span>
        <div style={{ display: "flex", gap: 6 }}>
          {l.evidence?.[0] && <button className="btn xs" onClick={() => openEvidence(l.evidence[0].id)}>Sources</button>}
          <button className="btn xs primary" disabled={l.decision === "avoid"} onClick={() => runAnalysis(l.mint)}>Full research</button>
        </div>
      </div>
    </div>
  );
}

export default function LaunchRadar() {
  const events = useStore((s) => s.events);
  const notify = useStore((s) => s.notify);
  const health = useStore((s) => s.health);
  const [run, setRun] = useState<any>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [maxAge, setMaxAge] = useState("24");
  const [minLiq, setMinLiq] = useState("10000");
  useEffect(() => {
    api("/api/launches").then((r) => { (r?.launches ?? []).forEach((l: any) => keepName(l.symbol, l.name)); if (r?.launches?.length) setRun(r); }).catch(() => {});
  }, []);
  const live = useMemo(() => (runId ? events.filter((e) => e.runId === runId && e.data?.kind === "launch").map((e) => e.data.launch) : []), [events, runId]);
  // Clear is personal: it hides the last run in this browser only; nothing is deleted
  const clearedAt = useCleared((x) => x.at.discoveries);
  const runAt = run?.finishedAt ?? run?.startedAt ?? 0;
  const hidden = !busy && !runId && !!run && runAt > 0 && runAt <= clearedAt;
  const launches = hidden ? [] : run && (!runId || run.runId === runId) ? run.launches : live;
  const start = async () => {
    const id = "radar_" + Date.now().toString(36);
    setRunId(id);
    setRun(null);
    setBusy(true);
    try {
      setRun(await api("/api/launches/run", { method: "POST", body: JSON.stringify({ runId: id, maxAgeHours: Number(maxAge), minLiquidityUsd: Number(minLiq) }) }));
    } catch (e: any) {
      notify(e.message);
    } finally {
      setBusy(false);
    }
  };
  const keyless = health?.coingecko?.plan === "public";
  return (
    <>
      <h1 className="page-title">Launch Radar</h1>
      <p className="page-sub">The agents pull freshly launched Solana tokens from CoinGecko's onchain feeds and research each one before you touch it: authorities decoded onchain, honeypot and Token 2022 risks, holder concentration and growth, dev wallet, liquidity pulls, early order flow, smart money and an early chart read. Every check links to its source.</p>
      <div className="card section lr-controls">
        <label className="lab">Launched within (hours)<input className="field" value={maxAge} onChange={(e) => setMaxAge(e.target.value.replace(/\D/g, ""))} /></label>
        <label className="lab">Min liquidity (USD)<input className="field" value={minLiq} onChange={(e) => setMinLiq(e.target.value.replace(/\D/g, ""))} /></label>
        <div className="muted" style={{ fontSize: 12.5, alignSelf: "center" }}>{keyless ? "Each run screens the most promising new launches." : "Each run screens the 10 most promising launches from CoinGecko's newest and hottest pools."}</div>
        <button className="btn primary" onClick={start} disabled={busy}>{busy ? "Agents researching…" : "Run Launch Radar"}</button>
      </div>
      {(busy || runId) && <div className="section"><HQ height={360} compact /></div>}
      {run?.summary && (
        <div className="cg-row" style={{ marginTop: 12 }}><CgCredit label="On-chain data powered by" api /></div>
      )}
      {run?.summary && (
        <div className="section lr-summary">
          <b style={{ fontSize: 15 }}>{String(run.summary).replace(/\.*$/, ".")}</b>
          <span className="muted" style={{ fontSize: 13 }}>{Object.entries(run.feeds ?? {}).map(([k, v]) => `${friendlyFeed(k)}: ${v}`).join(" · ")}</span>
          {!busy && launches.length > 0 && (
            <span style={{ marginLeft: "auto" }}><TimeFilter board="discoveries" /></span>
          )}
        </div>
      )}
      {hidden && (
        <div className="card section"><EmptyRange board="discoveries" what="launch results" /></div>
      )}
      <div className="grid g2 section">
        {launches.map((l: any, i: number) => <LaunchCard key={l.pool} l={l} rank={i + 1} />)}
        {busy && !launches.length && [0, 1].map((i) => <div key={i} className="skeleton" style={{ height: 320 }} />)}
      </div>
      {!busy && !launches.length && !hidden && <div className="card empty section"><h4>No launches screened yet</h4><div>Run the radar to have the agents research today's new tokens.</div></div>}
    </>
  );
}
