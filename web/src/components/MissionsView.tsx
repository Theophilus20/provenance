import { useEffect, useState } from "react";
import TimeFilter, { EmptyRange } from "./TimeFilter";
import { useCleared } from "../lib/cleared";
import { api, useStore } from "../lib/store";
import { ago } from "../lib/format";
import HQ from "./HQ";
import { MissionCard, MissionComposer, useMissions } from "./missions";

export default function MissionsView() {
  const health = useStore((s) => s.health);
  const notify = useStore((s) => s.notify);
  const { list, setList } = useMissions();
  const [minLiq, setMinLiq] = useState(String(health?.watch?.rules?.minLiquidityUsd ?? 50000));
  const [maxAge, setMaxAge] = useState("");
  const on = health?.watch?.on;
  const [switching, setSwitching] = useState(false);
  // patrol is shared by every visitor, so only the server operator can switch it
  const [canEdit, setCanEdit] = useState(true);
  useEffect(() => {
    api("/api/settings").then((s) => setCanEdit(Boolean(s.canEdit))).catch(() => {});
  }, []);
  const toggle = async () => {
    setSwitching(true);
    try {
      const r = await api("/api/watch", { method: "POST", body: JSON.stringify({ on: !on, rules: { minLiquidityUsd: Number(minLiq.replace(/[^\d.]/g, "")) || 0, maxAgeHours: maxAge ? Number(maxAge) : undefined } }) });
      // update the switch now instead of waiting for the next health refresh
      useStore.getState().setHealth({ ...(useStore.getState().health ?? {}), watch: { ...(health?.watch ?? {}), on: r.on, nextScan: r.nextScan, rules: r.rules } });
      notify(r.on ? "Autonomous patrol on. The Scout patrols on schedule and the team researches what it finds." : "Autonomous patrol off");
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
          <div style={{ fontWeight: 700, display: "flex", alignItems: "center", gap: 8 }}><span className={`dot ${on ? "on pulse" : ""}`} /> Autonomous patrol {on ? "is running" : "is off"}</div>
          <div className="muted" style={{ fontSize: 13, marginTop: 3 }}>{on ? `Next patrol ${health?.watch?.nextScan ? ago(health.watch.nextScan).replace(" ago", "") : "soon"}. The Scout sweeps pools, Sentinel and Chartist screen them, the best two get full research and the Auditor scores old calls.` : "Runs missions on its own schedule, with no clicks needed."}{!canEdit && " Patrol is shared by everyone on this server, so only the person running it can start or stop it."}</div>
        </div>
        <label className="lab">Min liquidity<input className="field" value={minLiq} disabled={!canEdit} onChange={(e) => setMinLiq(e.target.value)} /></label>
        <label className="lab">Max pool age (h)<input className="field" placeholder="Any" value={maxAge} disabled={!canEdit} onChange={(e) => setMaxAge(e.target.value)} /></label>
        <button className={`btn ${on ? "danger" : "primary"}`} onClick={toggle} disabled={switching || !canEdit}>{switching ? (on ? "Stopping…" : "Starting…") : on ? "Stop patrol" : "Start patrol"}</button>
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
