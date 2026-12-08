import { useEffect, useMemo, useState } from "react";
import CgCredit from "./CgCredit";
import { api, go, runAnalysis, useStore } from "../lib/store";
import { AGENT_META, PROVIDER_META, describeCallTitle, friendlyGap, ago, pct, price, short, signed, tone, usd, type AgentId, plainReason } from "../lib/format";
import { Ev, Cited, useEvidence } from "./Ev";
import LiveChart from "./LiveChart";
import HQ from "./HQ";
import { Trace } from "./Trace";
import { Chg } from "./ui";
import { signAndSend } from "../lib/wallet";

const VERDICT: Record<string, { cls: string; label: string; copy: string }> = {
  ACTIONABLE: { cls: "ok", label: "Actionable", copy: "Signals align with enough confidence to act within policy." },
  WATCH: { cls: "amber", label: "Watch", copy: "Not enough aligned evidence to act. Keep it on the radar." },
  REJECTED: { cls: "bad", label: "Rejected", copy: "A hard risk rule failed. Provenance will not build a trade." },
};

/* ── running state ─────────────────────────────────────────────────────── */
function Running({ query }: { query: string }) {
  const agents = useStore((s) => s.agents);
  return (
    <>
      <div className="crumbs"><a onClick={() => go("hq")}>Agent HQ</a> › <span>{query}</span></div>
      <h1 className="page-title">Researching {query}</h1>
      <p className="page-sub">The agents are gathering market, onchain and trading data in parallel. This usually takes under a minute.</p>
      <div className="section"><HQ height={330} compact /></div>
      <div className="card section panel-b">
        <div className="progress-list">
          {(Object.keys(AGENT_META) as AgentId[]).map((id) => {
            const a = agents[id];
            return (
              <div key={id} className="progress-item">
                <span className={`dot ${a?.state === "working" ? "amber pulse" : a?.state === "done" ? "on" : a?.state === "error" ? "off" : ""}`} style={{ marginTop: 6 }} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>{AGENT_META[id].label}</div>
                  <div className="t">{a?.text || AGENT_META[id].role}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className="coin section">
        <div className="skeleton" style={{ height: 520 }} />
        <div className="skeleton" style={{ height: 520 }} />
      </div>
    </>
  );
}

/* ── left column ───────────────────────────────────────────────────────── */
function Identity({ s, live }: { s: any; live: any }) {
  const notify = useStore((x) => x.notify);
  const t = s.target;
  const { byKey } = useEvidence();
  const chg = byKey.get("chg_24h")?.value as number | undefined;
  const f = s.fusion;
  const v = VERDICT[f.verdict] ?? VERDICT.WATCH;
  const livePrice = live?.close;
  return (
    <div>
      <div className="coin-id">
        {t.image ? <img src={t.image} alt="" /> : <span className="ph" />}
        <h1>{t.name}</h1>
        <span className="sym">{t.symbol}</span>
        <span className="chip" style={{ height: 22, fontSize: 11.5 }}>{t.dex}</span>
      </div>
      <div className="price-big">
        <Ev k="ref_price" />
        <Chg v={chg} />
      </div>
      {livePrice && <div className="muted" style={{ fontSize: 12.5 }}>Live {price(livePrice)} · {live.tf} chart</div>}
      <div style={{ display: "flex", gap: 12, marginTop: 10, flexWrap: "wrap" }}>
        <span className="addr" onClick={() => (navigator.clipboard.writeText(t.mint), notify("Mint address copied"))}>{short(t.mint, 5)} ⧉</span>
        <a className="addr" href={`https://www.geckoterminal.com/solana/pools/${t.pool}`} target="_blank" rel="noreferrer">GeckoTerminal ↗</a>
        {t.coingeckoId && <a className="addr" href={`https://www.coingecko.com/en/coins/${t.coingeckoId}`} target="_blank" rel="noreferrer">CoinGecko ↗</a>}
        <a className="addr" href={`https://solscan.io/token/${t.mint}`} target="_blank" rel="noreferrer">Solscan ↗</a>
      </div>

      <div className="card" style={{ marginTop: 18, padding: 16 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span className={`verdict-pill badge ${v.cls}`}>{v.label}</span>
          <span className="muted" style={{ fontSize: 12.5 }}>direction <b style={{ color: "var(--text)" }}>{f.direction}</b></span>
        </div>
        <div className="muted" style={{ fontSize: 13, marginTop: 8 }}>{v.copy}</div>
        <div className="grid g2" style={{ gap: 14, marginTop: 14 }}>
          <div>
            <div className="eyebrow">Composite score</div>
            <div className={`num ${tone(f.composite)}`} style={{ fontSize: 22, fontWeight: 700 }}>{signed(f.composite)}</div>
            <div className="div-bar" style={{ marginTop: 6 }}><i style={{ left: f.composite >= 0 ? "50%" : `${50 + f.composite * 50}%`, width: `${Math.abs(f.composite) * 50}%`, background: f.composite >= 0 ? "var(--up)" : "var(--down)" }} /></div>
          </div>
          <div>
            <div className="eyebrow">Confidence</div>
            <div className="num" style={{ fontSize: 22, fontWeight: 700 }}>{(f.confidence * 100).toFixed(0)}%</div>
            <div className="bar" style={{ marginTop: 6 }}><i style={{ left: 0, width: `${f.confidence * 100}%`, background: "var(--accent)" }} /></div>
          </div>
        </div>
        <div className="divider" />
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }} className="muted">
          <span>{s.evidence.length} evidence · {Object.keys(s.sources).length} sources</span>
          <span>{ago(s.createdAt)}</span>
        </div>
        <button className="btn sm" style={{ width: "100%", marginTop: 10 }} onClick={() => runAnalysis(t.mint)}>Research again</button>
      </div>

      <div className="rows" style={{ marginTop: 10 }}>
        <div className="row"><span className="k">Market cap</span><span className="v"><Ev k="mcap_usd" /></span></div>
        <div className="row"><span className="k">Fully diluted valuation</span><span className="v"><Ev k="fdv_usd" /></span></div>
        <div className="row"><span className="k">Liquidity</span><span className="v"><Ev k="liquidity_usd" /></span></div>
        <div className="row"><span className="k">24h trading volume</span><span className="v"><Ev k="volume_24h" /></span></div>
        <div className="row"><span className="k">Volume vs 24h pace</span><span className="v"><Ev k="vol_accel" />×</span></div>
        <div className="row"><span className="k">Holders</span><span className="v"><Ev k="holder_count" /></span></div>
        <div className="row"><span className="k">Top 10 holders</span><span className="v"><Ev k="top10_pct" /></span></div>
        <div className="row"><span className="k">GeckoTerminal score</span><span className="v"><Ev k="gt_score" /></span></div>
        <div className="row"><span className="k">Mint authority</span><span className="v"><Ev k="rpc_mint_authority" /></span></div>
        <div className="row"><span className="k">Freeze authority</span><span className="v"><Ev k="rpc_freeze_authority" /></span></div>
        <div className="row"><span className="k">Jupiter vs CoinGecko</span><span className="v"><Ev k="jup_gap_bps" /></span></div>
      </div>
      <div className="faint" style={{ fontSize: 12, marginTop: 8 }}>Underlined values open their exact source. <CgCredit label="Market and on-chain data powered by" api />, plus Solana and Jupiter.</div>
    </div>
  );
}

/* ── tabs ──────────────────────────────────────────────────────────────── */
/** Section by section analysis built from every agent's measurements; each finding links to its source. */
function FullAnalysis({ sections }: { sections: any[] }) {
  const [open, setOpen] = useState<Record<string, boolean>>(() => Object.fromEntries(sections.map((x) => [x.id, x.status === "danger" || x.status === "caution"])));
  const all = sections.every((x) => open[x.id]);
  return (
    <div className="card full-analysis">
      <div className="panel-h">
        <h3>Full analysis</h3>
        <span className="sub">{sections.length} areas checked by the agents, each finding linked to its source</span>
        <div className="right"><button className="btn xs ghost" onClick={() => setOpen(Object.fromEntries(sections.map((x) => [x.id, !all])))}>{all ? "Collapse all" : "Expand all"}</button></div>
      </div>
      <div className="fa-list">
        {sections.map((sec) => (
          <div key={sec.id} className={`fa-sec ${sec.status}`}>
            <button className="fa-head" onClick={() => setOpen({ ...open, [sec.id]: !open[sec.id] })} aria-expanded={!!open[sec.id]}>
              <span className={`fa-dot ${sec.status}`} />
              <b>{sec.title}</b>
              <span className="fa-sum">{sec.summary}</span>
              <span className={`badge ${sec.status === "danger" ? "bad" : sec.status === "caution" ? "amber" : sec.status === "ok" ? "ok" : "neutral"}`}>{sec.status === "danger" ? "Danger" : sec.status === "caution" ? "Caution" : sec.status === "ok" ? "OK" : "Unknown"}</span>
              <span className="fa-chev">{open[sec.id] ? "−" : "+"}</span>
            </button>
            {open[sec.id] && (
              <ul className="fa-findings">
                {sec.findings.map((fd: any, i: number) => (
                  <li key={i} className={fd.tone}>
                    <span className="fa-mark" />
                    <span>{fd.text} {fd.evidence.map((id: string) => <Cited key={id} text={`[${id}]`} />)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function Research({ s }: { s: any }) {
  const m = s.memo;
  const f = s.fusion;
  const [showRejected, setShowRejected] = useState(false);
  const verified = m.claims.filter((c: any) => c.verified).length;
  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="card panel-b">
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
          <span className="eyebrow">Research memo · {m.author === "llm" ? "written by the Reasoning Core" : "assembled from evidence"}</span>
          <span className={`badge ${m.grounding >= 0.9 ? "ok" : m.grounding >= 0.6 ? "amber" : "bad"}`} style={{ marginLeft: "auto" }} title="Claims whose every number matched the evidence they cite">
            {verified}/{m.claims.length} claims verified
          </span>
        </div>
        <div style={{ fontSize: 18, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.35 }}>{m.headline}</div>
        <p className="muted" style={{ margin: "8px 0 6px", lineHeight: 1.6 }}>{m.thesis}</p>
        {m.claims
          .filter((c: any) => showRejected || c.verified)
          .map((c: any, i: number) => (
            <div key={i} className={`claim ${c.verified ? "" : "bad"}`}>
              <span className="mk" style={{ background: c.verified ? "var(--up-soft)" : "var(--down-soft)", color: c.verified ? "var(--up)" : "var(--down)" }}>{c.verified ? "✓" : "✕"}</span>
              <div style={{ fontSize: 14 }}>
                <span className="txt">{c.text}</span>
                {c.evidence_ids.map((id: string) => <Cited key={id} text={`[${id}]`} />)}
                <span className={`badge ${c.kind === "bull" ? "ok" : c.kind === "bear" ? "bad" : c.kind === "risk" ? "amber" : "neutral"}`} style={{ height: 19, lineHeight: "19px", fontSize: 10.5, marginLeft: 6 }}>{c.kind}</span>
                {!c.verified && <div className="down" style={{ fontSize: 12, marginTop: 3 }}>Verifier: {c.reason}</div>}
              </div>
            </div>
          ))}
        {m.claims.some((c: any) => !c.verified) && (
          <button className="btn xs ghost" style={{ marginTop: 6 }} onClick={() => setShowRejected(!showRejected)}>
            {showRejected ? "Hide" : "Show"} claims the verifier rejected
          </button>
        )}
        <div className="grid g2" style={{ marginTop: 14, fontSize: 13.5 }}>
          <div><div className="eyebrow">Invalidation</div><div style={{ marginTop: 3 }}>{m.invalidation}</div></div>
          <div><div className="eyebrow">What would change the view</div><div style={{ marginTop: 3 }}>{m.changeMind}</div></div>
        </div>
        {m.scenarios && (
          <div className="scenarios">
            {(["bull", "base", "bear"] as const).map((k) => (
              <div key={k} className={`scenario ${k}`}>
                <div className="eyebrow">{k === "bull" ? "Bull case" : k === "base" ? "Base case" : "Bear case"}</div>
                <div>{m.scenarios[k]}</div>
              </div>
            ))}
          </div>
        )}
        {m.watch?.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <div className="eyebrow" style={{ marginBottom: 6 }}>What to watch next</div>
            <ul className="watch-list">{m.watch.map((w: string, i: number) => <li key={i}>{w}</li>)}</ul>
          </div>
        )}
      </div>
      {s.deepDive?.length > 0 && <FullAnalysis sections={s.deepDive} />}
      <div className="grid g2">
        <div className="card panel-b">
          <div className="eyebrow" style={{ marginBottom: 10 }}>How the verdict was formed</div>
          <div style={{ display: "grid", gap: 9 }}>
            {f.contributions.map((c: any) => (
              <div key={c.family} style={{ display: "grid", gridTemplateColumns: "90px 1fr 48px", gap: 12, alignItems: "center", fontSize: 13 }}>
                <span style={{ color: c.score === null ? "var(--faint)" : "var(--text-2)", textTransform: "capitalize" }}>{c.family}</span>
                <div className="div-bar">{c.score !== null && <i style={{ left: c.score >= 0 ? "50%" : `${50 + c.score * 50}%`, width: `${Math.abs(c.score) * 50}%`, background: c.score >= 0 ? "var(--up)" : "var(--down)" }} />}</div>
                <span className={`num ${tone(c.score)}`} style={{ textAlign: "right", fontWeight: 600 }} title={`weight ${c.weight.toFixed(3)} · learned reliability ${(c.learnedMean * 100).toFixed(0)}% (n=${c.samples})`}>{c.score === null ? "n/a" : signed(c.score)}</span>
              </div>
            ))}
          </div>
          <div className="divider" />
          <div className="why-list">{f.reasons.map((r: string, i: number) => <div key={i} className={i === 0 ? "why-lead" : "muted"}>{i === 0 ? "" : "• "}{plainReason(r)}</div>)}</div>
        </div>
        <Narrative s={s} />
      </div>
    </div>
  );
}

function Narrative({ s }: { s: any }) {
  const d = s.agents.narrative?.details ?? {};
  return (
    <div className="card panel-b">
      <div className="eyebrow" style={{ marginBottom: 10 }}>Narrative & market context</div>
      <div className="rows">
        <div className="row"><span className="k">SOL 24h</span><span className="v"><Ev k="sol_chg_24h" /></span></div>
        <div className="row"><span className="k">Relative strength vs SOL</span><span className="v"><Ev k="rs_vs_sol" /></span></div>
        {d.category && <div className="row"><span className="k">{d.category.name}</span><span className="v"><Ev k="category_chg_24h" /></span></div>}
        <div className="row"><span className="k">Fear & Greed</span><span className="v"><Ev k="fear_greed" /></span></div>
        <div className="row"><span className="k">CoinGecko trending</span><span className="v"><Ev k="cg_trending" /></span></div>
      </div>
      {(d.insights ?? []).slice(0, 3).map((x: any, i: number) => (
        <div key={i} style={{ marginTop: 12 }}>
          <div style={{ fontWeight: 600, fontSize: 13.5 }}>{x.title}</div>
          <div className="muted" style={{ fontSize: 13 }}>{x.description}</div>
        </div>
      ))}
      {!d.insights?.length && <div className="faint" style={{ fontSize: 12.5, marginTop: 10 }}>No AI insights or news published for this token yet.</div>}
    </div>
  );
}

function ChartReading({ s, live }: { s: any; live: any }) {
  const p = s.plan;
  const readings = s.agents.chartist?.details?.readings ?? [];
  const conf = s.agents.chartist?.details?.confluence;
  const pts = p ? [p.stop, p.entry, ...p.targets.map((t: any) => t.price)] : [];
  const lo = Math.min(...pts), hi = Math.max(...pts);
  const y = (v: number) => 100 - ((v - lo) / (hi - lo || 1)) * 100;
  return (
    <div className="grid" style={{ gap: 16 }}>
      {live && (
        <div className="card panel-b">
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
            <span className="eyebrow">Live read · {live.tf}</span>
            <span className={`badge ${live.bias === "bullish" ? "ok" : live.bias === "bearish" ? "bad" : "neutral"}`}>{live.bias} {signed(live.score)}</span>
            <span className="faint" style={{ fontSize: 12, marginLeft: "auto" }}>updates as candles stream in</span>
          </div>
          <div style={{ display: "grid", gap: 6 }}>
            {(live.notes ?? []).slice(0, 8).map((n: string, i: number) => <div key={i} style={{ fontSize: 13.5 }} className="muted">{n}</div>)}
          </div>
        </div>
      )}
      <div className="grid g2">
        {p && (
          <div className="card panel-b">
            <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 12 }}>
              <span className="eyebrow">Trade plan · {s.agents.chartist.details.primaryTf}</span>
              {p.side === "none" && <span className="badge amber">Bias bearish, no long setup</span>}
            </div>
            <div className="ladder">
              {[{ v: p.stop, l: "Stop", c: "var(--down)", sub: p.stopBasis }, { v: p.entry, l: "Entry", c: "var(--text)", sub: `risk ${p.riskPct}%` }, ...p.targets.map((t: any, i: number) => ({ v: t.price, l: `Target ${i + 1} · ${t.r}R`, c: "var(--up)", sub: t.basis }))].map((x, i) => (
                <div key={i} style={{ position: "absolute", left: 0, right: 0, top: `${y(x.v)}%`, transform: "translateY(-50%)", display: "grid", gridTemplateColumns: "1fr auto", gap: 10, alignItems: "center" }}>
                  <div style={{ borderTop: `1.5px dashed ${x.c}`, opacity: 0.55 }} />
                  <div style={{ fontSize: 12.5, textAlign: "right" }}>
                    <b className="num" style={{ color: x.c }}>{price(x.v)}</b> <span className="muted">{x.l}</span>
                    <div className="faint" style={{ fontSize: 11 }}>{x.sub}</div>
                  </div>
                </div>
              ))}
            </div>
            <div className="muted" style={{ fontSize: 13, marginTop: 10 }}>Invalidated on a {p.invalidation}.</div>
          </div>
        )}
        <div className="card" style={{ overflow: "hidden" }}>
          <div className="panel-h"><h3>Multi timeframe</h3><span className="sub">confluence {signed(conf?.score)} · {((conf?.agreement ?? 0) * 100).toFixed(0)}% agree</span></div>
          <div className="hscroll" style={{ marginTop: 8 }}><table className="t compact" style={{ minWidth: 460 }}>
            <thead><tr><th>Chart</th><th className="r">Score</th><th>Market</th><th>Trend</th><th className="r">RSI</th><th>Structure</th><th className="r">Confidence</th></tr></thead>
            <tbody>
              {readings.map((r: any) => (
                <tr key={r.tf}>
                  <td style={{ fontWeight: 600 }}>{r.tf}</td>
                  <td className={`r ${tone(r.score)}`} style={{ fontWeight: 600 }}><Ev k={`ta_score_${r.tf}`}>{signed(r.score)}</Ev></td>
                  <td className="muted" style={{ fontSize: 12.5 }}>{r.desk ? regimeLabel(r.desk.regime) : "n/a"}</td>
                  <td className="muted" style={{ fontSize: 12.5 }}>{r.trend.emaStack.replace(/ \(.*\)/, "")}</td>
                  <td className="r"><Ev k={`rsi_${r.tf}`} /></td>
                  <td className="muted" style={{ fontSize: 12.5 }}>{r.structure.bias}{r.volatility.squeeze ? " · squeeze" : ""}</td>
                  <td className="r">{r.confidence !== undefined ? <Ev k={`read_conf_${r.tf}`}>{`${Math.round(r.confidence * 100)}%`}</Ev> : "n/a"}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          {conf?.fightingHigherTimeframe?.length > 0 && (
            <div className="muted" style={{ fontSize: 12.5, padding: "10px 16px 14px" }}>
              The {conf.fightingHigherTimeframe.join(" and ")} {conf.fightingHigherTimeframe.length > 1 ? "charts go" : "chart goes"} against the {conf.higherTimeframe?.tf} trend, so {conf.fightingHigherTimeframe.length > 1 ? "they count" : "it counts"} half.
            </div>
          )}
        </div>
      </div>
      {readings.some((r: any) => r.desk) && <StrategyDesk readings={readings} primary={s.agents.chartist?.details?.primaryTf} />}
    </div>
  );
}

/** Every named strategy, whether it fires now, and how it has actually performed on this token's chart. */
function StrategyDesk({ readings, primary }: { readings: any[]; primary?: string }) {
  const withDesk = readings.filter((r) => r.desk);
  const [tf, setTf] = useState<string>(primary && withDesk.some((r) => r.tf === primary) ? primary : withDesk[0]?.tf);
  const rd = withDesk.find((r) => r.tf === tf) ?? withDesk[0];
  if (!rd) return null;
  const d = rd.desk;
  const rows = [...d.strategies].sort((a: any, b: any) => Math.abs(b.dir) - Math.abs(a.dir) || Math.abs(b.weight) - Math.abs(a.weight) || b.n - a.n);
  return (
    <div className="card" style={{ overflow: "hidden" }}>
      <div className="panel-h" style={{ flexWrap: "wrap", rowGap: 8 }}>
        <h3>Strategy desk</h3>
        <span className="sub">12 strategies, each tested on this token's own {rd.tf} history before it can count</span>
        <div className="right seg">
          {withDesk.map((r) => <button key={r.tf} className={r.tf === rd.tf ? "on" : ""} onClick={() => setTf(r.tf)}>{r.tf}</button>)}
        </div>
      </div>
      <div className="desk-sum">
        <div><span>Market type</span><b>{regimeLabel(d.regime).replace(/^w/, (ch) => ch.toUpperCase())}</b><em>{d.regimeWhy}</em></div>
        <div><span>Firing now</span><b>{d.active.length}</b><em>{d.active.filter((a: any) => a.n >= 8 && Math.abs(a.weight) > 0.05).length} with a proven record here</em></div>
        <div><span>Desk call</span><b className={tone(d.score)}>{signed(d.score)}</b><em>conviction {Math.round(d.conviction * 100)}%</em></div>
        <div><span>Data quality</span><b>{Math.round(d.quality.score * 100)}%</b><em>{d.quality.issues.length ? d.quality.issues.join(", ") : "complete and recent candles"}</em></div>
      </div>
      <div className="hscroll">
        <table className="t compact" style={{ minWidth: 780 }}>
          <thead><tr><th>Strategy</th><th>Now</th><th className="r">Record here</th><th className="r">Win rate</th><th className="r">Avg per trade</th><th>Verdict</th></tr></thead>
          <tbody>
            {rows.map((st: any) => (
              <tr key={st.id} className={st.dir ? "desk-live" : ""}>
                <td>
                  <div style={{ fontWeight: 600 }}>{st.name}</div>
                  <div className="faint" style={{ fontSize: 11.5, whiteSpace: "normal", maxWidth: 300 }}>{st.idea}</div>
                </td>
                <td>{st.dir ? <span className={`badge ${st.dir > 0 ? "ok" : "bad"}`}>{st.dir > 0 ? "Long setup" : "Short setup"}</span> : <span className="faint">Quiet</span>}</td>
                <td className="r num">{st.n ? `${st.wins} of ${st.n}` : "none yet"}</td>
                <td className="r num">{st.winRate !== null ? `${Math.round(st.winRate * 100)}%` : "n/a"}</td>
                <td className={`r num ${tone(st.expectancyR)}`}>{st.expectancyR !== null ? `${signed(st.expectancyR)}R` : "n/a"}</td>
                <td className="muted" style={{ fontSize: 12.5, whiteSpace: "normal", minWidth: 200 }}>{st.verdict}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="faint" style={{ fontSize: 11.5, padding: "10px 16px 14px" }}>
        Each past setup is scored as a trade: a win if price reaches 1.5× the average range before falling 1×, never using data after the signal. R is the result in units of that risk.
        {d.fib ? ` Golden pocket of the last ${d.fib.swing} swing: ${price(Math.min(d.fib.level618, d.fib.level650))} to ${price(Math.max(d.fib.level618, d.fib.level650))}.` : ""}
        {d.anchoredVwap ? ` VWAP anchored to the ${d.anchoredVwap.anchor}: ${price(d.anchoredVwap.price)}.` : ""}
        {d.ichimoku ? ` Ichimoku: price ${d.ichimoku.position}.` : ""}
      </div>
    </div>
  );
}

function Risk({ s }: { s: any }) {
  const d = s.agents.sentinel?.details ?? {};
  const mint = d.mint;
  const hp = s.evidence.find((e: any) => e.key === "is_honeypot")?.value;
  const check = (label: string, ok: boolean | null, k: string) => (
    <div className="row">
      <span className="k">
        <span style={{ width: 18, height: 18, borderRadius: 6, display: "inline-grid", placeItems: "center", fontSize: 11, fontWeight: 800, background: ok === null ? "var(--surface-2)" : ok ? "var(--up-soft)" : "var(--down-soft)", color: ok === null ? "var(--faint)" : ok ? "var(--up)" : "var(--down)" }}>{ok === null ? "?" : ok ? "✓" : "✕"}</span>
        <span style={{ color: "var(--text)" }}>{label}</span>
      </span>
      <span className="v"><Ev k={k} /></span>
    </div>
  );
  // "unknown" or an empty answer is not a pass: only an explicit "false" clears the honeypot check
  const hpKnown = hp === false || hp === "false" || hp === true || hp === "true";
  const ha = d.holderAnalysis;
  const sell = s.agents.executor?.details?.sellTest;
  const sellerFlag = s.flags.find((f: any) => f.code === "FEW_SELLERS");
  const safety: any[] = s.fusion?.safety ?? [];
  return (
    <div className="grid" style={{ gap: 16 }}>
      {safety.length > 0 && <SafetyGate safety={safety} verdict={s.fusion.verdict} />}
    <div className="grid g2">
      <div className="card panel-b">
        <div className="eyebrow" style={{ marginBottom: 6 }}>Security checks · decoded onchain and cross-checked with CoinGecko</div>
        <div className="rows">
          {check("Mint authority renounced", mint ? !mint.mintAuthority : null, "rpc_mint_authority")}
          {check("No freeze authority", mint ? !mint.freezeAuthority : null, "rpc_freeze_authority")}
          {(() => {
            const hc = String(s.evidence.find((e: any) => e.key === "honeypot_check")?.value ?? "").toLowerCase();
            const ok = hc.startsWith("no") ? true : hc.startsWith("yes") || hc.startsWith("likely") ? false : hpKnown ? !["true", true].includes(hp) : null;
            return check("Not a honeypot", ok, hc ? "honeypot_check" : "is_honeypot");
          })()}
          {check("Sell test: can sell back what you buy", !sell || sell.status === "unknown" ? null : sell.status !== "fail", "sell_test")}
          {mint?.extensions?.length > 0 && check("No dangerous Token-2022 extensions", !(mint.permanentDelegate || mint.defaultFrozen || mint.paused), "token2022_extensions")}
          {check("GeckoTerminal trust score ≥ 50", d.gtScore == null ? null : d.gtScore >= 50, "gt_score")}
          {check("Largest single wallet under 20%", ha?.largestWallet ? ha.largestWallet.pct < 20 : ha ? true : null, "largest_wallet_pct")}
          {check("Top 10 wallets under 50%", d.holders?.top10Pct == null ? null : d.holders.top10Pct < 50, "top10_pct")}
          {check("Real sellers in the market", sellerFlag ? sellerFlag.severity !== "block" : s.evidence.some((e: any) => e.key === "sells_1h" && e.value !== null) ? true : null, sellerFlag ? "seller_ratio_24h" : "sells_1h")}
          {check(`Liquidity ≥ ${usd(s.policy.minLiquidityUsd)}`, s.target ? !s.flags.some((f: any) => f.code === "THIN_LIQUIDITY") : null, "liquidity_usd")}
        </div>
        {ha && (
          <div className="muted" style={{ fontSize: 12.5, marginTop: 10, lineHeight: 1.5 }}>
            Pools, launchpad curves and vaults hold {ha.programPct.toFixed(1)}% of the supply and are left out of the wallet checks. They are program accounts, which no person can sign for.
          </div>
        )}
        {d.crossChecks?.map((c: any) => (
          <div key={c.field} style={{ fontSize: 12.5, marginTop: 8 }} className="muted">
            <span className={c.consistent ? "up" : "down"} style={{ fontWeight: 600 }}>{c.consistent ? "Sources agree" : "Sources disagree"}</span> on {c.field.replace("_", " ")}, CoinGecko “{String(c.coingecko)}”, onchain “{c.onchain ? short(c.onchain) : "none"}”
          </div>
        ))}
      </div>
      <div className="grid" style={{ gap: 16, alignContent: "start" }}>
        <div className="card panel-b">
          <div className="eyebrow" style={{ marginBottom: 4 }}>Risk flags</div>
          {s.flags.length ? (
            s.flags.map((f: any, i: number) => (
              <div className="flag" key={i}>
                <span className={`badge ${f.severity === "block" ? "bad" : f.severity === "warn" ? "amber" : "info"}`}>{f.severity === "block" ? "Blocking" : f.severity === "warn" ? "Warning" : "Info"}</span>
                <div>{f.message} {f.evidence.map((id: string) => <Cited key={id} text={`[${id}]`} />)}</div>
              </div>
            ))
          ) : (
            <div className="muted" style={{ fontSize: 13.5, padding: "8px 0" }}>No risk flags raised.</div>
          )}
        </div>
        {d.holders?.distribution && (
          <div className="card panel-b">
            <div className="eyebrow" style={{ marginBottom: 10 }}>Holder distribution</div>
            <div style={{ display: "flex", height: 10, borderRadius: 6, overflow: "hidden", gap: 2 }}>
              {Object.entries(d.holders.distribution).map(([k, v]: any, i) => <div key={k} title={`${k}: ${v}%`} style={{ flex: Number(v), background: ["var(--down)", "var(--warn)", "var(--accent)", "var(--up)"][i] ?? "var(--faint)" }} />)}
            </div>
            <div style={{ display: "flex", gap: 14, marginTop: 8, fontSize: 12.5, flexWrap: "wrap" }} className="muted">
              {Object.entries(d.holders.distribution).map(([k, v]: any) => <span key={k}>{k === "top_10" ? "Top 10" : k === "rest" ? "Rest" : k.replace("_", " to ")} <b style={{ color: "var(--text)" }}>{Number(v).toFixed(1)}%</b></span>)}
            </div>
          </div>
        )}
        {ha && (
          <div className="card" style={{ overflow: "hidden" }}>
            <div className="panel-h"><h3>Who holds the supply</h3><span className="sub">{ha.source === "onchain" ? "read onchain" : "CoinGecko balances over onchain supply"}</span></div>
            <div className="hscroll">
              <table className="t compact" style={{ minWidth: 360 }}>
                <thead><tr><th>Holder</th><th>Type</th><th className="r">Share</th></tr></thead>
                <tbody>
                  {[...ha.wallets.slice(0, 8).map((w: any) => ({ ...w, kind: "Wallet" })), ...ha.programs.slice(0, 3).map((p: any) => ({ ...p, kind: "Pool or program" }))]
                    .sort((a: any, b: any) => b.pct - a.pct)
                    .map((h: any) => (
                      <tr key={h.address} className="click" onClick={() => window.open(`https://solscan.io/account/${h.address}`, "_blank")}>
                        <td className="code" style={{ fontSize: 12.5 }}>{short(h.address)}{h.label ? <span className="muted"> · {h.label}</span> : null}</td>
                        <td><span className={`badge ${h.kind === "Wallet" ? (h.pct >= 20 ? "bad" : h.pct >= 10 ? "amber" : "neutral") : "info"}`}>{h.kind}</span></td>
                        <td className="r num" style={{ fontWeight: 600 }}>{h.pct.toFixed(2)}%</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
    </div>
  );
}

/** Poll the network until the transaction is confirmed, fails, or is dropped (about 75 seconds). */
async function waitForConfirmation(sig: string): Promise<{ status: "ok" } | { status: "fail"; why: string }> {
  const t0 = Date.now();
  let seen = false;
  while (Date.now() - t0 < 75_000) {
    await new Promise((r) => setTimeout(r, 1500));
    const r = await api<any>(`/api/tx/${sig}`).catch(() => null);
    if (!r) continue;
    if (r.status === "confirmed" || r.status === "finalized") return { status: "ok" };
    if (r.status === "failed") return { status: "fail", why: "The transaction failed on Solana, usually because the price moved past your slippage. Nothing was bought; only the small network fee was used." };
    if (r.status === "pending" && r.slot) seen = true;
  }
  return { status: "fail", why: seen ? "Still not confirmed after 75 seconds. Check it on Solscan before trying again." : "The network never picked up the transaction, so nothing was bought. Try again." };
}

/** Token marks for the pay selector. */
/** Official token logos, as published on CoinGecko. */
const PAY_LOGO: Record<"USDC" | "SOL" | "USDT", string> = {
  USDC: "https://coin-images.coingecko.com/coins/images/6319/small/USDC.png?1769615602",
  SOL: "https://coin-images.coingecko.com/coins/images/4128/small/solana.png?1718769756",
  USDT: "https://coin-images.coingecko.com/coins/images/325/small/Tether.png?1696501661",
};
function PayIcon({ t }: { t: "USDC" | "SOL" | "USDT" }) {
  return <img src={PAY_LOGO[t]} alt="" width={18} height={18} className="pay-logo" loading="lazy" />;
}

/** The checks that must be PROVEN before Provenance will call a token Actionable. */
function SafetyGate({ safety, verdict }: { safety: any[]; verdict: string }) {
  const proven = safety.filter((x) => x.proven).length;
  const all = proven === safety.length;
  return (
    <div className={`card safety-gate ${all ? "ok" : verdict === "REJECTED" ? "bad" : "warn"}`}>
      <div className="sg-head">
        <div>
          <div className="eyebrow">Safety gate</div>
          <b>{all ? "Every safety check is proven" : `${proven} of ${safety.length} safety checks proven`}</b>
          <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
            {all ? "Nothing here guarantees a profit, but the usual scam signs were checked and cleared." : "A token is only Actionable when every check below is proven. Unknown counts as not proven."}
          </div>
        </div>
        <span className="sg-count num">{proven}/{safety.length}</span>
      </div>
      <div className="sg-grid">
        {safety.map((c) => (
          <div key={c.key} className={`sg-item ${c.proven ? "ok" : "no"}`}>
            <span className="sg-dot">{c.proven ? "✓" : "!"}</span>
            <div>
              <div className="sg-label">{c.label}</div>
              <div className="sg-detail">{c.detail}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** older saved reads used a hyphenated label */
const regimeLabel = (r: string) => (r === "breakout-prone" ? "coiling" : r);

const windowLabel = (w: string) => {
  const m = String(w).match(/^(?:(m|min|h)(\d+)|(\d+)(m|h))$/i);
  if (!m) return w;
  const unit = (m[1] ?? m[4]).toLowerCase().startsWith("m") ? "min" : "h";
  const n = Number(m[2] ?? m[3]);
  return unit === "min" ? `${n} min` : n === 1 ? "1 hour" : `${n} hours`;
};

function Flow({ s, trades }: { s: any; trades: any[] }) {
  const d = s.agents.flow?.details ?? {};
  // newest first, one row per trade even if the feed repeats it
  const sortedTrades = useMemo(() => {
    const seen = new Set<string>();
    return [...trades].sort((a, b) => b.t - a.t).filter((t) => {
      const k = `${t.tx}:${t.usd}:${t.side}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [trades]);
  return (
    <div className="grid g2">
      <div className="card" style={{ overflow: "hidden" }}>
        <div className="panel-h"><h3>Transactions by window</h3></div>
        <div className="hscroll" style={{ marginTop: 8 }}>
        <table className="t compact nowrap" style={{ minWidth: 560 }}>
          <thead><tr><th>Window</th><th className="r">Buys</th><th className="r">Sells</th><th className="r">Buyers / sellers</th><th className="r">Volume</th><th className="r">Price</th></tr></thead>
          <tbody>
            {(d.windows ?? []).map((w: any) => (
              <tr key={w.w}>
                <td style={{ fontWeight: 600 }}>{windowLabel(w.w)}</td>
                <td className="r up">{w.buys ?? "n/a"}</td>
                <td className="r down">{w.sells ?? "n/a"}</td>
                <td className="r">{w.buyers ?? "n/a"} / {w.sellers ?? "n/a"}</td>
                <td className="r">{usd(w.volUsd)}</td>
                <td className="r"><Chg v={w.priceChg} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        <div className="panel-b">
          <div className="rows">
            <div className="row"><span className="k">Buy share (1h)</span><span className="v"><Ev k="buy_ratio_1h" /></span></div>
            <div className="row"><span className="k">Net taker flow</span><span className="v"><Ev k="tape_net_usd" /></span></div>
            <div className="row"><span className="k">Whale prints</span><span className="v"><Ev k="tape_whales" /></span></div>
            <div className="row"><span className="k">Turnover (volume / liquidity)</span><span className="v"><Ev k="turnover" /></span></div>
          </div>
        </div>
      </div>
      <div className="card" style={{ overflow: "hidden" }}>
        <div className="panel-h"><h3>Live trades</h3><span className="sub">streaming</span></div>
        <div className="hscroll" style={{ maxHeight: 460, overflowY: "auto", marginTop: 8 }}>
          <table className="t compact nowrap" style={{ minWidth: 420 }}>
            <thead><tr><th>Time</th><th>Side</th><th className="r">Size</th><th className="r">Price</th></tr></thead>
            <tbody>
              {sortedTrades.map((t) => (
                <tr key={t.tx + t.t} className="click" onClick={() => window.open(`https://solscan.io/tx/${t.tx}`, "_blank")}>
                  <td className="muted">{new Date(t.t).toLocaleTimeString()}</td>
                  <td><span className={`badge ${t.side === "buy" ? "ok" : "bad"}`}>{t.side === "buy" ? "Buy" : "Sell"}</span></td>
                  <td className="r" style={{ fontWeight: (t.usd ?? 0) >= 5000 ? 700 : 500 }}>{usd(t.usd)}</td>
                  <td className="r muted">{t.priceUsd ? price(t.priceUsd) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!trades.length && <div className="empty" style={{ padding: 28 }}>Waiting for trades…</div>}
        </div>
        <div className="cg-row"><CgCredit label="On-chain trades powered by" api /></div>
      </div>
    </div>
  );
}

function Execution({ s }: { s: any }) {
  const d = s.agents.executor?.details ?? {};
  const wallet = useStore((x) => x.wallet);
  const notify = useStore((x) => x.notify);
  const prefs = useStore((x) => x.prefs);
  const [amount, setAmount] = useState(String(Math.min(prefs.buyAmount, d.sizing?.recommendedUsd || prefs.buyAmount)));
  const [busy, setBusy] = useState(false);
  const [ms, setMs] = useState("");
  // buy flow: every step is visible so a press never feels like nothing happened
  const [phase, setPhase] = useState<"idle" | "checking" | "signing" | "confirming" | "done" | "error">("idle");
  const [failed, setFailed] = useState<{ sig?: string; why: string } | null>(null);
  // pay with any of the three: the amount stays in dollars, SOL is converted at the live price
  const [pay, setPay] = useState<"USDC" | "SOL" | "USDT">(() => (localStorage.getItem("pv-pay") as any) || "USDC");
  const solUsd: number | null = useStore((x) => x.market?.prices?.solana?.usd ?? null);
  const choosePay = (p: "USDC" | "SOL" | "USDT") => (setPay(p), localStorage.setItem("pv-pay", p));
  const [done, setDone] = useState<{ sig: string; usd: number; paid: string } | null>(null);
  const [ack, setAck] = useState(false);
  const rejected = s.fusion.verdict === "REJECTED";
  const unproven: any[] = (s.fusion?.safety ?? []).filter((x: any) => !x.proven);
  const needsAck = !rejected && unproven.length > 0;
  const defaultAmount = String(Math.min(prefs.buyAmount, d.sizing?.recommendedUsd || prefs.buyAmount) || prefs.buyAmount);
  const maxGap = Math.max(...(d.depth ?? []).map((p: any) => Math.abs(p.gapBps ?? 0)), s.policy.maxPriceGapBps);
  const buy = async () => {
    if (!wallet) return useStore.getState().setWalletModal(true);
    const amt = Number(amount);
    if (!(amt > 0)) return notify("Enter an amount in dollars");
    if (needsAck && !ack) return notify("Tick the box to confirm you understand the unproven checks");
    if (amt > prefs.confirmAbove && !confirm(`Build a $${amt} swap from ${pay} to ${s.target.symbol} for your wallet to review?`)) return;
    setBusy(true);
    setDone(null);
    setFailed(null);
    setPhase("checking");
    try {
      const r = await api("/api/swap/build", { method: "POST", body: JSON.stringify({ mint: s.target.mint, amountUsd: amt, account: wallet, signalId: s.signalId, pay }) });
      setPhase("signing");
      const sig = await signAndSend(r.transaction);
      // sent is not bought: wait for the network to confirm it actually went through
      setPhase("confirming");
      const outcome = await waitForConfirmation(sig);
      if (outcome.status === "ok") {
        setDone({ sig, usd: amt, paid: `${r.payAmount ?? amt} ${r.pay ?? pay}` });
        setPhase("done");
        // a finished buy clears the form, so the next one starts fresh
        setAmount(defaultAmount);
        setAck(false);
        notify(`Bought $${amt} of ${s.target.symbol}. Confirmed onchain.`);
      } else {
        setFailed({ sig, why: outcome.why });
        setPhase("idle");
        notify(outcome.why);
      }
    } catch (e: any) {
      setPhase("error");
      notify(/reject|denied|cancel/i.test(e.message ?? "") ? "You cancelled in your wallet. Nothing was sent." : e.message);
      setTimeout(() => setPhase((p) => (p === "error" ? "idle" : p)), 2500);
    } finally {
      setBusy(false);
    }
  };
  const propose = async () => {
    if (!wallet) return useStore.getState().setWalletModal(true);
    if (!ms) return notify("Enter the Squads multisig address");
    setBusy(true);
    try {
      const r = await api("/api/squads/propose", { method: "POST", body: JSON.stringify({ multisig: ms, member: wallet, mint: s.target.mint, amountUsd: Number(amount), direction: "buy", signalId: s.signalId }) });
      notify(`Proposal #${r.transactionIndex} drafted. Approve in your wallet.`);
      const sig = await signAndSend(r.transaction);
      notify(`Proposal created (${sig.slice(0, 8)}…). ${Math.max(0, r.threshold - 1)} more approval(s) needed in Squads.`);
      window.open(r.squadsUrl, "_blank");
    } catch (e: any) {
      notify(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid g2">
      <div className="card panel-b">
        <div className="eyebrow" style={{ marginBottom: 12 }}>Real trade price vs CoinGecko price, by order size</div>
        <div style={{ display: "grid", gap: 10 }}>
          {(d.depth ?? []).map((p: any) => (
            <div key={p.sizeUsd} style={{ display: "grid", gridTemplateColumns: "60px 1fr 74px", gap: 12, alignItems: "center", fontSize: 13.5 }}>
              <span className="muted">${p.sizeUsd >= 1000 ? p.sizeUsd / 1000 + "K" : p.sizeUsd}</span>
              <div className="bar" style={{ height: 8 }}>{p.gapBps !== null && <i style={{ left: 0, width: `${Math.max(3, Math.min(100, (Math.abs(p.gapBps) / maxGap) * 100))}%`, background: Math.abs(p.gapBps) > s.policy.maxPriceImpactBps ? "var(--down)" : Math.abs(p.gapBps) > s.policy.maxPriceGapBps ? "var(--warn)" : "var(--up)" }} />}</div>
              <span className="num" style={{ textAlign: "right", fontWeight: 600 }}>{p.gapBps !== null ? <Ev k={`jup_gap_${p.sizeUsd}`}>{`${(p.gapBps / 100).toFixed(2)}%`}</Ev> : <span className="faint">No route</span>}</span>
            </div>
          ))}
        </div>
        <div className="divider" />
        <div className="rows">
          <div className="row"><span className="k">Largest size within {(s.policy.maxPriceImpactBps / 100).toFixed(1)}% impact</span><span className="v"><Ev k="max_exec_usd" /></span></div>
          <div className="row"><span className="k">Recommended size</span><span className="v">{usd(d.sizing?.recommendedUsd)}</span></div>
          <div className="row"><span className="k">Risk at stop</span><span className="v">{usd(d.sizing?.riskUsdAtStop)}</span></div>
        </div>
        <div className="faint" style={{ fontSize: 12, marginTop: 6 }}>{(d.sizing?.basis ?? []).join(" · ")}</div>
      </div>
      <div className="grid" style={{ gap: 16, alignContent: "start" }}>
        <div className="card panel-b">
          <div className="eyebrow" style={{ marginBottom: 10 }}>Buy with your wallet</div>
          {needsAck && (
            <label className="buy-warn">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
              <span>
                <b>Not proven safe yet.</b> {unproven.map((u: any) => u.label.toLowerCase()).join(", ")}. I understand this is not a buy call and I could lose what I spend.
              </span>
            </label>
          )}
          <div className="pay-with">
            <span className="muted">Pay with</span>
            <div className="pay-seg">
              {(["USDC", "SOL", "USDT"] as const).map((p) => (
                <button key={p} className={pay === p ? "on" : ""} disabled={busy} onClick={() => choosePay(p)}>
                  <PayIcon t={p} /> <span data-notranslate>{p}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="buy-row">
            <div className="buy-amount">
              <span>$</span>
              <input inputMode="decimal" value={amount} disabled={busy} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
              <em className="num">{pay === "SOL" ? (solUsd && Number(amount) > 0 ? `≈ ${(Number(amount) / solUsd).toFixed(Number(amount) / solUsd < 1 ? 4 : 3)} SOL` : "SOL") : pay}</em>
            </div>
            <button className={`btn-buy ${phase}`} disabled={rejected || busy || (needsAck && !ack)} onClick={buy}>
              {rejected ? (
                "Blocked by risk policy"
              ) : phase === "checking" ? (
                <><span className="spin" /> Rechecking the live price…</>
              ) : phase === "signing" ? (
                <><span className="spin" /> Approve in your wallet…</>
              ) : phase === "confirming" ? (
                <><span className="spin" /> Confirming on Solana…</>
              ) : phase === "error" ? (
                "Not sent, try again"
              ) : (
                <>Buy {s.target.symbol} <span className="arrow">→</span></>
              )}
            </button>
          </div>
          <div className="quick-amounts">
            {[10, 25, 50, 100].map((v) => <button key={v} className="chip-btn" disabled={busy} onClick={() => setAmount(String(v))}>${v}</button>)}
          </div>
          {failed && (
            <div className="buy-failed">
              <span className="x">!</span>
              <div>
                <b>Not bought</b>
                <div className="muted" style={{ fontSize: 12.5 }}>{failed.why}</div>
              </div>
              {failed.sig && <a className="btn sm" href={`https://solscan.io/tx/${failed.sig}`} target="_blank" rel="noreferrer">Check on Solscan ↗</a>}
            </div>
          )}
          {done && (
            <div className="buy-done">
              <span className="tick">✓</span>
              <div>
                <b>Bought ${done.usd} of {s.target.symbol}</b> <span className="muted num" style={{ fontSize: 12.5 }}>· paid {done.paid}</span>
                <div className="muted" style={{ fontSize: 12.5 }}>Sent from your wallet. It confirms onchain in a few seconds.</div>
              </div>
              <a className="btn sm" href={`https://solscan.io/tx/${done.sig}`} target="_blank" rel="noreferrer">View on Solscan ↗</a>
            </div>
          )}
          <div className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>The live Jupiter quote is rechecked against CoinGecko before your wallet sees the transaction. Provenance never holds keys. Research only, not financial advice.</div>
          <div className="divider" />
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <a className="btn sm" href={d.actions?.dialUrl} target="_blank" rel="noreferrer">Open as Blink ↗</a>
            <button className="btn sm" onClick={() => (navigator.clipboard.writeText(d.actions?.blinkUrl ?? ""), notify("Solana Action URL copied"))}>Copy Action URL</button>
          </div>
        </div>
        <div className="card panel-b">
          <div className="eyebrow" style={{ marginBottom: 10 }}>Treasury proposal · Squads</div>
          <div style={{ display: "flex", gap: 8 }}>
            <input className="field code" placeholder="Squads multisig address" value={ms} onChange={(e) => setMs(e.target.value.trim())} style={{ fontSize: 12.5 }} />
            <button className="btn" disabled={rejected || busy} onClick={propose}>Draft</button>
          </div>
          <div className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>Creates the vault transaction and proposal and casts your approval. Funds move only after the multisig threshold approves.</div>
        </div>
      </div>
    </div>
  );
}

function Sources({ s }: { s: any }) {
  const openSource = useStore((x) => x.openSource);
  const list = useMemo(() => Object.values(s.sources as Record<string, any>).filter((x: any) => x.status < 400).sort((a: any, b: any) => a.fetchedAt - b.fetchedAt), [s]);
  const byProvider = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of list as any[]) {
      const label = PROVIDER_META[x.provider]?.label ?? x.provider;
      m.set(label, (m.get(label) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [list]);
  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="card" style={{ overflow: "hidden" }}>
        <div className="panel-h"><h3>What the agents checked</h3><span className="sub">{list.length} checks behind this verdict · open any one to see where the numbers came from</span></div>
        <div className="checked-sum">
          {byProvider.map(([label, n]) => (
            <span key={label} className="chip"><span className="dot" style={{ background: Object.values(PROVIDER_META).find((p) => p.label === label)?.color }} />{label} <b>{n}</b></span>
          ))}
        </div>
        <div style={{ maxHeight: 520, overflow: "auto", marginTop: 4 }}>
          <table className="t compact">
            <thead><tr><th>What was checked</th><th className="hide-sm">Source</th><th className="r">Time</th></tr></thead>
            <tbody>
              {list.map((x: any) => {
                const p = PROVIDER_META[x.provider];
                return (
                  <tr key={x.id} className="click" onClick={() => openSource(x.id)}>
                    <td style={{ fontWeight: 500 }}>{describeCallTitle(x.endpoint, x.provider, x.url)}</td>
                    <td className="hide-sm" style={{ whiteSpace: "nowrap" }}><span className="dot" style={{ background: p?.color, marginRight: 7 }} />{p?.label ?? x.provider}</td>
                    <td className="r muted" style={{ whiteSpace: "nowrap" }}>{new Date(x.fetchedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      {s.gaps.length > 0 && (
        <div className="card panel-b">
          <div className="eyebrow" style={{ marginBottom: 8 }}>Not available this time, so nothing was guessed</div>
          {s.gaps.map((g: string, i: number) => <div key={i} className="muted" style={{ fontSize: 13, padding: "4px 0" }}>• {friendlyGap(g)}</div>)}
        </div>
      )}
    </div>
  );
}

/* ── page ──────────────────────────────────────────────────────────────── */
const TABS = ["Research", "Chart reading", "Risk", "Order flow", "Trade", "Agents", "Sources"] as const;

export default function TokenView() {
  const route = useStore((x) => x.route);
  const s = useStore((x) => x.signal);
  const loading = useStore((x) => x.signalLoading);
  const runInput = useStore((x) => x.runInput);
  const runId = useStore((x) => x.runId);
  const [tab, setTab] = useState<(typeof TABS)[number]>("Research");
  const [live, setLive] = useState<any>(null);
  const [trades, setTrades] = useState<any[]>([]);
  const arg = route.arg ?? "";
  // symbols are compared without a leading "$" so "WIF" finds a token listed as "$WIF"
  const norm = (v?: string) => (v ?? "").trim().replace(/^\$/, "").toLowerCase();
  const matches = s && arg && [s.input, s.target.mint, s.target.symbol, s.target.pool].some((x: string) => x && norm(x) === norm(arg));

  useEffect(() => {
    setLive(null);
    setTrades([]);
  }, [s?.signalId]);
  // Opening a token URL: reuse a signal from the last 15 minutes, otherwise start research
  useEffect(() => {
    if (!arg || matches || (loading && runInput?.toLowerCase() === arg.toLowerCase())) return;
    let cancelled = false;
    (async () => {
      const list = await api<any[]>("/api/signals").catch(() => []);
      const k = norm(arg);
      const hit = list.find((x) => Date.now() - x.createdAt < 15 * 60_000 && [x.mint, x.symbol, x.pool].some((v: string) => v && norm(v) === k));
      if (cancelled) return;
      if (hit) void useStore.getState().loadSignal(hit.id);
      else void runAnalysis(arg);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arg]);

  if (!matches) return <Running query={arg || runInput || "token"} />;

  return (
    <>
      <div className="crumbs"><a onClick={() => go("hq")}>Agent HQ</a> › <span>{s.target.symbol}</span></div>
      <div className="coin">
        <Identity s={s} live={live} />
        <div style={{ minWidth: 0 }}>
          <div className="card panel-b">
            <LiveChart pool={s.target.pool} mint={s.target.mint} onReading={setLive} onTrade={(t) => setTrades((x) => [t, ...x].slice(0, 60))} />
          </div>
          <div className="tabs" style={{ marginTop: 22 }}>
            {TABS.map((t) => (
              <button key={t} className={`tab ${tab === t ? "on" : ""}`} onClick={() => setTab(t)}>
                {t}
                {t === "Risk" && s.flags.length > 0 && <span className="count">{s.flags.length}</span>}
                {t === "Sources" && <span className="count">{Object.keys(s.sources).length}</span>}
              </button>
            ))}
          </div>
          {tab === "Research" && <Research s={s} />}
          {tab === "Chart reading" && <ChartReading s={s} live={live} />}
          {tab === "Risk" && <Risk s={s} />}
          {tab === "Order flow" && <Flow s={s} trades={trades} />}
          {tab === "Trade" && <Execution s={s} />}
          {tab === "Agents" && (
            <div className="grid" style={{ gap: 16 }}>
              <HQ height={330} compact />
              <Trace runId={s.runId ?? runId} />
            </div>
          )}
          {tab === "Sources" && <Sources s={s} />}
        </div>
      </div>
    </>
  );
}
