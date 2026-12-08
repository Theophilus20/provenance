import { useState } from "react";
import CgCredit from "./CgCredit";
import { api, useStore } from "../lib/store";
import { price, usd } from "../lib/format";

export default function TreasuryView() {
  const wallet = useStore((s) => s.wallet);
  const notify = useStore((s) => s.notify);
  const openSource = useStore((s) => s.openSource);
  const [addr, setAddr] = useState("");
  const [maxSingle, setMaxSingle] = useState("35");
  const [minStable, setMinStable] = useState("30");
  const [burn, setBurn] = useState("");
  const [r, setR] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const check = async (a = addr || wallet || "") => {
    if (!a) return notify("Enter a wallet or Squads vault address");
    setBusy(true);
    try {
      setR(await api(`/api/treasury/${a}?maxSinglePct=${maxSingle}&minStablePct=${minStable}&monthlyBurnUsd=${burn || 0}`));
    } catch (e: any) {
      notify(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid" style={{ gap: 16 }}>
      <div>
        <h1 className="page-title">Treasury</h1>
        <p className="page-sub">Monitor a DAO or startup treasury on Solana: exposure limits, stablecoin runway and policy breaches, then draft the rebalance as a Squads proposal from any token page.</p>
      </div>
      <div className="panel">
        <div className="panel-h">
          <h3>Treasury monitor</h3>
          <span className="sub">DAO / startup treasury: exposure limits, stablecoin runway, rebalance via Squads</span>
        </div>
        <div className="panel-b treasury-form">
          <label className="lab">Wallet or Squads vault<input className="field mono" placeholder={wallet ?? "address"} value={addr} onChange={(e) => setAddr(e.target.value.trim())} /></label>
          <label className="lab">Max per token %<input className="field num" value={maxSingle} onChange={(e) => setMaxSingle(e.target.value)} /></label>
          <label className="lab">Min stablecoins %<input className="field num" value={minStable} onChange={(e) => setMinStable(e.target.value)} /></label>
          <label className="lab">Monthly burn $<input className="field num" placeholder="optional" value={burn} onChange={(e) => setBurn(e.target.value)} /></label>
          <button className="btn primary" onClick={() => check()} disabled={busy}>{busy ? "Checking…" : "Check treasury"}</button>
        </div>
      </div>
      {r && (
        <>
          <div className="cg-row" style={{ marginTop: 0 }}><CgCredit label="Wallet balances and prices by" /></div>
          <div className="grid g4">
            <div className="panel"><div className="stat"><span className="l">Total value</span><span className="v">{usd(r.totalUsd)}</span></div></div>
            <div className="panel"><div className="stat"><span className="l">Stablecoins</span><span className="v">{usd(r.stableUsd)}</span><span className="muted" style={{ fontSize: 11 }}>{r.stablePct?.toFixed(1) ?? "n/a"}% of treasury</span></div></div>
            <div className="panel"><div className="stat"><span className="l">Runway</span><span className="v">{r.runwayMonths !== null ? `${r.runwayMonths.toFixed(1)} mo` : "n/a"}</span><span className="muted" style={{ fontSize: 11 }}>stablecoins ÷ monthly burn</span></div></div>
            <div className="panel"><div className="stat"><span className="l">Policy breaches</span><span className={`v ${r.breaches.length ? "down" : "up"}`}>{r.breaches.length}</span><span className="muted" style={{ fontSize: 11 }}>{r.unpriced} unpriced positions</span></div></div>
          </div>
          {r.breaches.length > 0 && (
            <div className="panel">
              {r.breaches.map((b: string, i: number) => (
                <div className="flag" key={i}>
                  <span className="badge bad">breach</span>
                  <span style={{ fontSize: 12 }}>{b}</span>
                </div>
              ))}
              <div className="flag">
                <span className="badge info">next</span>
                <span style={{ fontSize: 12 }} className="muted">Analyse the over-weight token, then use “Draft” under Execution → Squads to propose the rebalance swap for multisig approval.</span>
              </div>
            </div>
          )}
          <div className="panel">
            <div className="panel-h"><h3>Holdings</h3></div>
            <div className="panel-b tight hscroll">
              <table className="t" style={{ minWidth: 560 }}>
                <thead>
                  <tr>
                    <th>token</th>
                    <th className="r">amount</th>
                    <th className="r">price</th>
                    <th className="r">value</th>
                    <th>weight</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {r.holdings.map((h: any) => {
                    const w = r.totalUsd ? ((h.valueUsd ?? 0) / r.totalUsd) * 100 : 0;
                    return (
                      <tr key={h.mint}>
                        <td><b style={{ fontWeight: 600 }}>{h.symbol}</b> {h.stable && <span className="badge info" style={{ height: 16, lineHeight: "16px", fontSize: 9 }}>stable</span>}</td>
                        <td className="r num">{h.amount.toLocaleString("en-US", { maximumFractionDigits: 4 })}</td>
                        <td className="r num">{price(h.priceUsd)}</td>
                        <td className="r num">{usd(h.valueUsd)}</td>
                        <td style={{ width: 200 }}>
                          <div className="bar"><i style={{ left: 0, width: `${Math.min(100, w)}%`, background: !h.stable && w > Number(maxSingle) ? "var(--down)" : "var(--info)" }} /></div>
                        </td>
                        <td className="r">{h.sourceId && <button className="btn sm ghost" onClick={() => openSource(h.sourceId)}>src</button>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
