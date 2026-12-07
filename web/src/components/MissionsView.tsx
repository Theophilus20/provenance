import { useEffect, useState } from "react";
import TimeFilter, { EmptyRange } from "./TimeFilter";
import { useCleared } from "../lib/cleared";
import { useStore } from "../lib/store";
import { ago } from "../lib/format";
import HQ from "./HQ";
import { MissionCard, MissionComposer, useMissions } from "./missions";
import { intervalLabel, usePatrol } from "../lib/patrol";

export default function MissionsView() {
  const notify = useStore((s) => s.notify);
  const { list, setList } = useMissions();
  // this browser's own patrol: every visitor can run one, and its rounds land in their own missions
  const patrol = usePatrol((s) => s.p);
  const [minLiq, setMinLiq] = useState("50000");
  const [maxAge, setMaxAge] = useState("");
  const [every, setEvery] = useState(900);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    usePatrol.getState().load();
    const iv = setInterval(() => usePatrol.getState().load(), 20_000);
    return () => clearInterval(iv);
  }, []);
  useEffect(() => {
    if (!patrol || loaded) return;
    setMinLiq(String(patrol.rules.minLiquidityUsd ?? ""));
    setMaxAge(patrol.rules.maxAgeHours ? String(patrol.rules.maxAgeHours) : "");
    setEvery(patrol.intervalSec);
    setLoaded(true);
  }, [patrol, loaded]);
  const on = Boolean(patrol?.on);
  const [switching, setSwitching] = useState(false);
  const toggle = async () => {
    setSwitching(true);
    try {
      const r = await usePatrol.getState().update({ on: !on, intervalSec: every, rules: { minLiquidityUsd: Number(minLiq.replace(/[^\d.]/g, "")) || 0, maxAgeHours: maxAge ? Number(maxAge) : undefined } });
      notify(r.on ? `Your patrol is on. Every ${intervalLabel(r.intervalSec)} the team sweeps new pools and files a mission here.` : "Your patrol is off");
    } catch (e: any) {
      notify(e.message);
    } finally {
      setSwitching(false);
    }
  };
  const running = list.filter((m) => m.status === "planning" || m.status === "running");
  const clearedAt = useCleared((x) => x.at.missions);
  const visible = list.filter((m) => m.createdAt > clearedAt || m.status === "running" || m.status === "planning");
  return (
    <>
      <h1 className="page-title">Missions</h1>
      <p className="page-sub">Tell the agents what you need in plain words. They plan the work, split it between specialists, carry it out on live data and file a report with every number linked to its source.</p>
      <div className="section">
        <MissionComposer big onCreated={(m) => setList((l) => [m, ...l])} />
      </div>
      {running.length > 0 && (
        <div className="section">
          <HQ height={300} compact />
        </div>
      )}
      <div className="card section patrol">
        <div>
          <div style={{ fontWeight: 700, display: "flex", alignItems: "center", gap: 8 }}><span className={`dot ${on ? "on pulse" : ""}`} /> Your autonomous patrol {on ? "is running" : "is off"}</div>
          <div className="muted" style={{ fontSize: 13, marginTop: 3 }}>{on ? `Next round ${patrol?.nextScan && patrol.nextScan > Date.now() ? "in " + ago(2 * Date.now() - patrol.nextScan).replace(" ago", "") : "soon"}. The Scout sweeps pools, Sentinel and Chartist screen them, the best one gets full research, and each round is filed below as a mission.` : "Runs missions on a schedule with no clicks needed. It is yours alone, uses your own risk limits, and pauses by itself if you are away for two hours."}</div>
        </div>
        <label className="lab">Min liquidity<input className="field" value={minLiq} onChange={(e) => setMinLiq(e.target.value)} /></label>
        <label className="lab">Max pool age (h)<input className="field" placeholder="Any" value={maxAge} onChange={(e) => setMaxAge(e.target.value)} /></label>
        <label className="lab">Every<select className="field" value={every} onChange={(e) => { const v = Number(e.target.value); setEvery(v); if (on) void usePatrol.getState().update({ intervalSec: v }); }}>{(patrol?.intervals ?? [300, 900, 1800, 3600]).map((s) => <option key={s} value={s}>{intervalLabel(s)}</option>)}</select></label>
        <button className={`btn ${on ? "danger" : "primary"}`} onClick={toggle} disabled={switching}>{switching ? (on ? "Stopping…" : "Starting…") : on ? "Stop patrol" : "Start patrol"}</button>
      </div>
      {list.length > 0 && (
        <div className="board-bar">
          <span className="muted">{visible.length} of {list.length} mission{list.length === 1 ? "" : "s"} shown</span>
          <TimeFilter board="missions" />
        </div>
      )}
      <div className="section grid g2">
        {visible.map((m) => <MissionCard key={m.id} m={m} expanded={m.status !== "done"} />)}
      </div>
      {list.length > 0 && !visible.length && <div className="card section"><EmptyRange board="missions" what="missions" /></div>}
      {!list.length && <div className="card empty section"><h4>No missions yet</h4><div>Try “Research BONK” or “Patrol new pools over $100k liquidity”.</div></div>}
    </>
  );
}
