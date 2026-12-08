import { useEffect, useMemo, useState } from "react";
import CgCredit from "./CgCredit";
import TimeFilter, { EmptyRange } from "./TimeFilter";
import { useCleared } from "../lib/cleared";
import { keepName } from "../lib/i18n";
import { api, go, runAnalysis, useStore } from "../lib/store";
import { usePatrol } from "../lib/patrol";
import { ago, pct, price, signed, tone, usd } from "../lib/format";
import HQ from "./HQ";
import { MissionCard, MissionComposer, Stamp, useMissions } from "./missions";

function SignalRiver({ pools }: { pools: any[] }) {
  if (!pools.length) return null;
  const items = [...pools, ...pools];
  return (
    <div className="river">
      <div className="river-track">
        {items.map((x, i) => (
          <button key={i} className="river-item" onClick={() => runAnalysis(x.baseMint)} title={`Research ${x.baseSymbol}`}>
            {x.baseImage ? <img src={x.baseImage} alt="" /> : <span className="ph" />}
            <b>{x.baseSymbol}</b>
            <span className="num muted">{price(x.priceUsd)}</span>
            <span className={`river-chg ${tone(x.change.h1)}`}>{pct(x.change.h1, 1)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function HeatField({ pools }: { pools: any[] }) {
  const max = Math.max(1, ...pools.map((p) => p.volume.h24 ?? 0));
  return (
    <div className="heat">
      {pools.slice(0, 18).map((p, i) => {
        const chg = p.change.h1 ?? 0;
        const mag = Math.min(1, Math.abs(chg) / 25);
        const grow = Math.max(1, Math.sqrt((p.volume.h24 ?? 0) / max) * 10);
        return (
          <button key={p.address} className="heat-tile" style={{ flexGrow: grow, animationDelay: `${i * 35}ms`, ["--heat" as any]: chg >= 0 ? `color-mix(in srgb, var(--up) ${12 + mag * 55}%, var(--surface))` : `color-mix(in srgb, var(--down) ${12 + mag * 55}%, var(--surface))` }} onClick={() => runAnalysis(p.baseMint)}>
            <b>{p.baseSymbol}</b>
            <span className={tone(chg)}>{pct(chg, 1)}</span>
            <span className="muted">{usd(p.volume.h24)}</span>
          </button>
        );
      })}
    </div>
  );
}

export default function Home() {
  const market = useStore((s) => s.market);
  const agents = useStore((s) => s.agents);
  const events = useStore((s) => s.events);
  const health = useStore((s) => s.health);
  const loadSignal = useStore((s) => s.loadSignal);
  const { list, setList } = useMissions();
  const [signals, setSignals] = useState<any[]>([]);
  // one row per token: the newest verdict wins (the list arrives newest first)
  const latestPerToken = useMemo(() => {
    const seen = new Set<string>();
    return signals.filter((s) => {
      const k = String(s.symbol ?? s.mint).replace(/^\$/, "").toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [signals]);
  const patrol = usePatrol((s) => s.p);
  useEffect(() => {
    usePatrol.getState().load();
    const iv = setInterval(() => usePatrol.getState().load(), 30_000);
    return () => clearInterval(iv);
  }, []);
  const [scout, setScout] = useState<any>(null);
  const [radar, setRadar] = useState<any>(null);
  const lastSignalSeq = useMemo(() => events.filter((e) => e.type === "signal" || e.data?.kind === "scout-done" || e.data?.kind === "radar-done").at(-1)?.seq ?? 0, [events]);
  useEffect(() => {
    api("/api/signals").then((l: any[]) => (l.forEach((x) => keepName(x.symbol, x.name)), setSignals(l))).catch(() => {});
    api("/api/scout/latest").then((r: any) => ((r?.screened ?? []).forEach((c: any) => keepName(c.symbol, c.name)), setScout(r))).catch(() => {});
    api("/api/launches").then((r: any) => ((r?.launches ?? []).forEach((l: any) => keepName(l.symbol, l.name)), setRadar(r))).catch(() => {});
  }, [lastSignalSeq]);
  // Discoveries: the most recent of the Scout's patrol and the Launch Radar
  const discoveries = useMemo(() => {
    const fromScout = (scout?.screened ?? []).map((c: any) => ({ key: c.pool, mint: c.mint, symbol: c.symbol, image: c.image, line: c.reasons?.[0] ?? "", badge: c.decision === "deep-dive" ? "Deep dive" : c.decision === "reject" ? "Rejected" : "Watch", cls: c.decision === "deep-dive" ? "ok" : c.decision === "reject" ? "bad" : "amber" }));
    const fromRadar = (radar?.launches ?? []).map((l: any) => ({ key: l.pool, mint: l.mint, symbol: String(l.symbol).replace(/^\$/, ""), image: l.image, line: `grade ${l.grade}, ${l.score}/100${l.redFlags?.length ? `, ${l.redFlags[0]}` : ""}`, badge: l.decision === "research" ? "Research" : l.decision === "avoid" ? "Avoid" : "Watch", cls: l.decision === "research" ? "ok" : l.decision === "avoid" ? "bad" : "amber" }));
    const scoutAt = scout?.finishedAt ?? 0, radarAt = radar?.finishedAt ?? 0;
    if (fromRadar.length && (radarAt >= scoutAt || !fromScout.length)) return { list: fromRadar, source: "from the latest Launch Radar", at: radarAt };
    return { list: fromScout, source: "from the Scout's last patrol", at: scoutAt };
  }, [scout, radar]);

  // Clear is personal: it hides what came before, in this browser only (nothing is deleted)
  const cleared = useCleared((x) => x.at);
  const visibleMissions = list.filter((m) => m.createdAt > cleared.missions || m.status === "running" || m.status === "planning");
  const visibleVerdicts = latestPerToken.filter((s) => s.createdAt > cleared.verdicts);
  const visibleDiscoveries = (discoveries.at ?? 0) > cleared.discoveries ? discoveries.list : [];
  const working = Object.values(agents).filter((a) => a.state === "working").length;
  // only requests the agents make while researching, not the page's own background refresh
  const calls = events.filter((e) => e.type === "call" && e.agent !== "system").length;
  const pools = market?.trendingPools ?? [];
  const top = pools[0]?.baseSymbol;
  const suggestions = [top ? `Research ${top}` : "", "Patrol new pools under 24h with $50k liquidity"].filter(Boolean);

  return (
    <>
      <div className="hq-head">
        <div>
          <h1 className="page-title">Agent HQ</h1>
          <p className="page-sub">Eight AI agents research the Solana long tail with CoinGecko, Solana and Jupiter data. Every movement you see is a real step: a data request, a handoff or a verdict. Hover an agent to see what it is doing. Everything here is yours alone: your research, verdicts, missions, patrol and limits are never shown to anyone else.</p>
        </div>
        <div className="hq-stats" title="These numbers count only the research you started in this browser.">
          <div><b className="num">{working}</b><span>working now</span></div>
          <div><b className="num">{calls}</b><span>data calls</span></div>
          <div><b className="num">{signals.length}</b><span>verdicts filed</span></div>
          <button className={`patrol-stat ${patrol?.on ? "on" : ""}`} onClick={() => go("missions")} title="Open your patrol controls">
            <b><span className={`dot ${patrol?.on ? "on pulse" : ""}`} /> {patrol?.on ? "On" : "Off"}</b>
            <span>your patrol</span>
          </button>
        </div>
      </div>

      <div className="section" data-tour="hq-room">
        <HQ height={470} />
      </div>

      <div className="section" data-tour="composer">
        <MissionComposer big suggestions={suggestions} onCreated={(m) => setList((l) => [m, ...l])} />
      </div>

      <div className="grid g3 section">
        <div>
          <div className="section-h"><h2>Missions</h2><span className="sub">live</span><div className="right"><TimeFilter board="missions" /><button className="btn xs ghost" onClick={() => go("missions")}>All missions</button></div></div>
          <div className="grid" style={{ gap: 12 }}>
            {visibleMissions.slice(0, 3).map((m) => <MissionCard key={m.id} m={m} />)}
            {!list.length && <div className="card empty" style={{ padding: 28 }}><h4>No missions yet</h4><div style={{ fontSize: 13 }}>Dispatch one above and watch the floor come alive.</div></div>}
            {list.length > 0 && !visibleMissions.length && <div className="card"><EmptyRange board="missions" what="missions" /></div>}
          </div>
        </div>
        <div>
          <div className="section-h"><h2>Verdicts</h2><span className="sub">latest research</span><div className="right"><TimeFilter board="verdicts" /><button className="btn xs ghost" onClick={() => go("record")}>Track record</button></div></div>
          <div className="card">
            {visibleVerdicts.slice(0, 6).map((s) => (
              <button key={s.id} className="verdict-row" onClick={() => loadSignal(s.id, true)}>
                <div style={{ minWidth: 0 }}>
                  <b>{s.symbol}</b>
                  <div className="muted" style={{ fontSize: 12 }}>{ago(s.createdAt)} · score <span className={tone(s.score)}>{signed(s.score)}</span> · {Math.round(s.confidence * 100)}%</div>
                </div>
                <Stamp verdict={s.verdict} small />
              </button>
            ))}
            {!signals.length && <div className="empty" style={{ padding: 28 }}>Verdicts appear here as the Arbiter stamps them.</div>}
            {signals.length > 0 && !visibleVerdicts.length && <EmptyRange board="verdicts" what="verdicts" />}
          </div>
        </div>
        <div>
          <div className="section-h"><h2>Discoveries</h2><span className="sub">{discoveries.source}</span><div className="right"><TimeFilter board="discoveries" /></div></div>
          <div className="card">
            {visibleDiscoveries.slice(0, 6).map((c: any) => (
              <button key={c.key} className="verdict-row" onClick={() => go("token", c.mint)}>
                <div style={{ display: "flex", gap: 10, alignItems: "center", minWidth: 0 }}>
                  {c.image ? <img src={c.image} alt="" width={26} height={26} style={{ borderRadius: "50%" }} /> : null}
                  <div style={{ minWidth: 0 }}>
                    <b>{c.symbol}</b>
                    <div className="muted" style={{ fontSize: 12, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{c.line}</div>
                  </div>
                </div>
                <span className={`badge ${c.cls}`}>{c.badge}</span>
              </button>
            ))}
            {!discoveries.list.length && <div className="empty" style={{ padding: 28 }}>Send the Scout on patrol or run the Launch Radar to fill this board.</div>}
            {discoveries.list.length > 0 && !visibleDiscoveries.length && <EmptyRange board="discoveries" what="discoveries" />}
          </div>
        </div>
      </div>

      <div className="section">
        <div className="section-h"><h2>Market pulse</h2><span className="sub">trending Solana pools by 1h move · tap any token to dispatch a research mission</span></div>
        <SignalRiver pools={pools} />
        <HeatField pools={pools} />
        <div className="cg-row"><CgCredit label="On-chain data powered by" api /></div>
      </div>
    </>
  );
}
