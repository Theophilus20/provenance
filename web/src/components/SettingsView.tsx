import { useEffect, useState, type ReactNode } from "react";
import { api, go, loadRisk, saveRisk, useStore } from "../lib/store";
import { intervalLabel, usePatrol } from "../lib/patrol";

const RISK_NAMES: Record<string, string> = { maxPositionUsd: "Maximum position", humanApprovalUsd: "Human approval above", maxPriceGapBps: "Max price gap", maxPriceImpactBps: "Max price impact", minLiquidityUsd: "Minimum pool liquidity", maxTop10Pct: "Max top 10 holder share", minAgeHours: "Minimum token age" };
import { LANGS, useI18n } from "../lib/i18n";
import { startTour } from "./Tour";

function Section({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <div className="card section" style={{ display: "grid", gridTemplateColumns: "280px 1fr", gap: 32, padding: 24 }}>
      <div>
        <div style={{ fontWeight: 700, fontSize: 15 }}>{title}</div>
        <div className="muted" style={{ fontSize: 13, marginTop: 4, lineHeight: 1.55 }}>{sub}</div>
      </div>
      <div style={{ display: "grid", gap: 16, alignContent: "start" }}>{children}</div>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="set-field">
      <div className="set-label">
        <div style={{ fontWeight: 600, fontSize: 14 }}>{label}</div>
        {hint && <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>{hint}</div>}
      </div>
      <div className="set-control">{children}</div>
    </div>
  );
}

function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button onClick={() => onChange(!on)} aria-pressed={on} style={{ width: 42, height: 24, borderRadius: 999, border: 0, cursor: "pointer", background: on ? "var(--accent)" : "var(--line-2)", position: "relative", transition: "background 0.15s" }}>
      <span style={{ position: "absolute", top: 3, left: on ? 21 : 3, width: 18, height: 18, borderRadius: "50%", background: "#fff", transition: "left 0.15s", boxShadow: "0 1px 3px rgba(0,0,0,0.25)" }} />
    </button>
  );
}

const Status = ({ ok, label }: { ok: boolean; label: string }) => <span className={`badge ${ok ? "ok" : "neutral"}`}>{label}</span>;

export default function SettingsView() {
  const lang = useI18n((x) => x.lang);
  const theme = useStore((s) => s.theme);
  const setTheme = useStore((s) => s.setTheme);
  const prefs = useStore((s) => s.prefs);
  const setPrefs = useStore((s) => s.setPrefs);
  const notify = useStore((s) => s.notify);
  const [srv, setSrv] = useState<any>(null);
  const [risk, setRisk] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const patrol = usePatrol((x) => x.p);

  // risk limits are personal: saved in this browser and applied to your own research and trades
  useEffect(() => {
    api("/api/settings")
      .then((x) => {
        setSrv(x);
        const mine = loadRisk() ?? {};
        setRisk(Object.fromEntries(Object.entries(x.defaults ?? x.risk).map(([k, v]) => [k, String(mine[k] ?? v)])));
      })
      .catch(() => {});
    usePatrol.getState().load();
  }, []);

  const save = () => {
    setSaving(true);
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(risk)) {
      const n = Number(v);
      const [lo, hi] = srv?.bounds?.[k] ?? [-Infinity, Infinity];
      if (!Number.isFinite(n) || n < lo || n > hi) {
        notify(`${RISK_NAMES[k] ?? k} must be between ${Number(lo).toLocaleString()} and ${Number(hi).toLocaleString()}`);
        setSaving(false);
        return;
      }
      out[k] = n;
    }
    saveRisk(out);
    setSaving(false);
    notify("Your risk limits are saved. They apply to your own research and trades from now on.");
  };
  const reset = () => {
    saveRisk(null);
    setRisk(Object.fromEntries(Object.entries(srv?.defaults ?? {}).map(([k, v]) => [k, String(v)])));
    notify("Risk limits are back to the defaults");
  };

  const riskField = (k: string, label: string, hint: string, unit: string) => (
    <Field key={k} label={label} hint={hint}>
      <div className="search" style={{ width: 150, margin: 0, background: "var(--surface)", border: "1px solid var(--line-2)" }}>
        <input value={risk[k] ?? ""} onChange={(e) => setRisk({ ...risk, [k]: e.target.value.replace(/[^\d.]/g, "") })} style={{ textAlign: "right" }} />
        <span className="muted" style={{ fontSize: 12.5 }}>{unit}</span>
      </div>
    </Field>
  );

  return (
    <>
      <h1 className="page-title">Settings</h1>
      <p className="page-sub">Everything here is yours alone and saved in this browser: preferences, risk limits and your patrol. Changing them never affects anyone else.</p>

      <Section title="Appearance" sub="Choose how Provenance looks. Your choice is remembered on this device.">
        <Field label="Theme">
          <div className="seg">
            <button className={theme === "light" ? "on" : ""} onClick={() => setTheme("light")}>Light</button>
            <button className={theme === "dark" ? "on" : ""} onClick={() => setTheme("dark")}>Dark</button>
            <button onClick={() => setTheme(matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")}>System</button>
          </div>
        </Field>
      </Section>

      <Section title="Language and help" sub="Use Provenance in your language, or replay the guided tour of every feature.">
        <Field label="Language" hint="The whole app switches, including agent messages">
          <button className="btn" onClick={() => useI18n.getState().setPicker(true)}>
            <span data-notranslate>{LANGS.find((l) => l.code === lang)?.name ?? "English"}</span> · Change
          </button>
        </Field>
        <Field label="Guided tour" hint="A one minute walk through every part of the app">
          <button className="btn" onClick={() => startTour()}>Take the tour</button>
        </Field>
      </Section>

      <Section title="Chart & chart crew" sub="The chart crew are pixel agents that read the chart live: Chartist draws levels and flags patterns, Sentinel guards levels, Flow catches trades, Arbiter calls the bias.">
        <Field label="Show the chart crew" hint="Pixel agents on top of the price chart"><Toggle on={prefs.crew} onChange={(v) => setPrefs({ crew: v })} /></Field>
        <Field label="Crew speed" hint="How fast they walk and talk">
          <div className="seg">
            {[0.5, 1, 1.5, 2].map((s) => <button key={s} className={prefs.crewSpeed === s ? "on" : ""} onClick={() => setPrefs({ crewSpeed: s })}>{s}×</button>)}
          </div>
        </Field>
        <Field label="Default timeframe">
          <div className="seg">
            {(["1m", "5m", "15m", "1h", "4h", "1d"] as const).map((t) => <button key={t} className={prefs.defaultTf === t ? "on" : ""} onClick={() => setPrefs({ defaultTf: t })}>{t.toUpperCase()}</button>)}
          </div>
        </Field>
        <Field label="Chart style">
          <div className="seg">
            <button className={prefs.chartMode === "area" ? "on" : ""} onClick={() => setPrefs({ chartMode: "area" })}>Price line</button>
            <button className={prefs.chartMode === "candles" ? "on" : ""} onClick={() => setPrefs({ chartMode: "candles" })}>Candles</button>
          </div>
        </Field>
        <Field label="Indicators" hint="EMA 21 / 50 overlays"><Toggle on={prefs.overlays} onChange={(v) => setPrefs({ overlays: v })} /></Field>
      </Section>

      <Section title="Your risk limits" sub="Your own hard limits, checked in code before any of your research is judged or any transaction is built. A safety floor stops anyone from loosening them too far.">
        {srv ? (
          <>
            {riskField("maxPositionUsd", "Maximum position", "Largest trade Provenance will ever build", "USD")}
            {riskField("humanApprovalUsd", "Human approval above", "Larger trades require explicit confirmation", "USD")}
            {riskField("maxPriceGapBps", "Max Jupiter vs CoinGecko gap", "Refuse to act when sources disagree", "bps")}
            {riskField("maxPriceImpactBps", "Max price impact", "Caps executable size from the depth probe", "bps")}
            {riskField("minLiquidityUsd", "Minimum pool liquidity", "Thinner pools are rejected", "USD")}
            {riskField("maxTop10Pct", "Max top 10 holder share", "Concentration warning threshold", "%")}
            {riskField("minAgeHours", "Minimum token age", "Younger tokens can never be Actionable, however clean they look", "hours")}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button className="btn primary" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save my limits"}</button>
              <button className="btn" onClick={reset}>Use defaults</button>
            </div>
          </>
        ) : (
          <div className="skeleton" style={{ height: 200 }} />
        )}
      </Section>

      <Section title="Your autonomous patrol" sub="Your own patrol sweeps new pools on a schedule, researches the strongest candidate and files each round in your Missions. It uses your risk limits and pauses if you are away for two hours.">
        <Field label="Patrol" hint={patrol?.on ? "Running for you" : "Off"}>
          <button className={`btn ${patrol?.on ? "danger" : "primary"}`} onClick={async () => { try { const r = await usePatrol.getState().update({ on: !patrol?.on }); notify(r.on ? "Your patrol is on" : "Your patrol is off"); } catch (e: any) { notify(e.message); } }}>{patrol?.on ? "Stop patrol" : "Start patrol"}</button>
        </Field>
        <Field label="Run every" hint="How often your patrol sweeps">
          <div className="seg">
            {(patrol?.intervals ?? [300, 900, 1800, 3600]).map((v) => <button key={v} className={patrol?.intervalSec === v ? "on" : ""} onClick={() => usePatrol.getState().update({ intervalSec: v }).catch((e) => notify(e.message))}>{intervalLabel(v)}</button>)}
          </div>
        </Field>
        <div><button className="btn" onClick={() => go("missions")}>Open Missions</button></div>
      </Section>

      <Section title="Wallet & trading" sub="Defaults for the Trade tab. Your wallet always shows the full transaction before you sign.">
        <Field label="Default buy amount">
          <div className="search" style={{ width: 150, margin: 0, background: "var(--surface)", border: "1px solid var(--line-2)" }}>
            <span className="muted">$</span>
            <input value={prefs.buyAmount} onChange={(e) => setPrefs({ buyAmount: Number(e.target.value.replace(/[^\d.]/g, "")) || 0 })} style={{ textAlign: "right" }} />
          </div>
        </Field>
        <Field label="Ask before buying above" hint="An extra confirmation step in the app">
          <div className="search" style={{ width: 150, margin: 0, background: "var(--surface)", border: "1px solid var(--line-2)" }}>
            <span className="muted">$</span>
            <input value={prefs.confirmAbove} onChange={(e) => setPrefs({ confirmAbove: Number(e.target.value.replace(/[^\d.]/g, "")) || 0 })} style={{ textAlign: "right" }} />
          </div>
        </Field>
      </Section>

      <Section title="Connections" sub="Services Provenance works with. Access keys stay on the server and never reach your browser.">
        {srv ? (
          <>
            <Field label="CoinGecko" hint="Market, onchain and launch data"><Status ok={srv.coingecko.plan !== "public"} label={srv.coingecko.plan !== "public" ? "Full access" : "Limited"} /></Field>
            <Field label="Live updates" hint="Prices, trades and candles as they happen"><Status ok={srv.coingecko.websocket} label={srv.coingecko.websocket ? "Streaming" : "Refreshing"} /></Field>
            <Field label="AI reasoning" hint="Writes research memos and plans missions"><Status ok={srv.llm.enabled} label={srv.llm.enabled ? "On" : "Off"} /></Field>
            <Field label="Solana" hint="Onchain checks and transactions"><Status ok label="Connected" /></Field>
            <Field label="Jupiter" hint="Trade routing and live trade prices"><Status ok label="Connected" /></Field>
            <Field label="Share link address" hint="Used for Blink links people can open from X or Discord"><span className="code muted" style={{ fontSize: 12.5 }}>{srv.solana.publicBaseUrl}</span></Field>
          </>
        ) : (
          <div className="skeleton" style={{ height: 160 }} />
        )}
      </Section>

      <Section title="Local data" sub="Reset preferences stored in this browser.">
        <div>
          <button className="btn danger" onClick={() => (localStorage.removeItem("provenance-prefs"), localStorage.removeItem("provenance-theme"), location.reload())}>Reset preferences</button>
        </div>
      </Section>
    </>
  );
}
