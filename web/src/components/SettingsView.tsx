import { useEffect, useState, type ReactNode } from "react";
import { api, useStore } from "../lib/store";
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
  const [interval, setIntervalSec] = useState("300");
  const [saving, setSaving] = useState(false);
  const [opKey, setOpKey] = useState("");

  const load = () =>
    api("/api/settings").then((s) => {
      setSrv(s);
      setRisk(Object.fromEntries(Object.entries(s.risk).map(([k, v]) => [k, String(v)])));
      setIntervalSec(String(s.watch.intervalSec));
      return s;
    });
  useEffect(() => {
    load().catch(() => {});
  }, []);
  const locked = Boolean(srv && !srv.canEdit);
  const unlock = async () => {
    sessionStorage.setItem("pv-operator", opKey.trim());
    const s = await load().catch(() => null);
    if (!s?.canEdit) {
      sessionStorage.removeItem("pv-operator");
      notify("That operator key is not right");
    } else notify("Settings unlocked for this tab");
    setOpKey("");
  };
  const lockNote = locked && (
    <div className="op-lock">
      <div className="muted" style={{ fontSize: 13, lineHeight: 1.55 }}>These limits are shared by everyone using this server, so only the person running it can change them.</div>
      {srv?.operatorToken && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <div className="search" style={{ width: 220, margin: 0, background: "var(--surface)", border: "1px solid var(--line-2)" }}>
            <input type="password" autoComplete="off" placeholder="Operator key" value={opKey} onChange={(e) => setOpKey(e.target.value)} onKeyDown={(e) => e.key === "Enter" && opKey && unlock()} />
          </div>
          <button className="btn" onClick={unlock} disabled={!opKey}>Unlock</button>
        </div>
      )}
    </div>
  );

  const save = async () => {
    setSaving(true);
    try {
      const r = await api("/api/settings", { method: "POST", body: JSON.stringify({ risk: Object.fromEntries(Object.entries(risk).map(([k, v]) => [k, Number(v)])), watch: { intervalSec: Number(interval) } }) });
      setSrv((s: any) => ({ ...s, risk: r.risk }));
      notify("Risk policy saved, every new signal and trade uses it immediately");
    } catch (e: any) {
      notify(e.message);
    } finally {
      setSaving(false);
    }
  };

  const riskField = (k: string, label: string, hint: string, unit: string) => (
    <Field key={k} label={label} hint={hint}>
      <div className="search" style={{ width: 150, margin: 0, background: "var(--surface)", border: "1px solid var(--line-2)" }}>
        <input value={risk[k] ?? ""} disabled={locked} onChange={(e) => setRisk({ ...risk, [k]: e.target.value.replace(/[^\d.]/g, "") })} style={{ textAlign: "right" }} />
        <span className="muted" style={{ fontSize: 12.5 }}>{unit}</span>
      </div>
    </Field>
  );

  return (
    <>
      <h1 className="page-title">Settings</h1>
      <p className="page-sub">Preferences are saved in this browser. Risk policy and automation apply to the Provenance server and are written to the audit log.</p>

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

      <Section title="Risk policy" sub="Hard limits enforced in code before any transaction is built. Signals that break a blocking rule are rejected, never softened.">
        {srv ? (
          <>
            {lockNote}
            {riskField("maxPositionUsd", "Maximum position", "Largest trade Provenance will ever build", "USD")}
            {riskField("humanApprovalUsd", "Human approval above", "Larger trades require explicit confirmation", "USD")}
            {riskField("maxPriceGapBps", "Max Jupiter vs CoinGecko gap", "Refuse to act when sources disagree", "bps")}
            {riskField("maxPriceImpactBps", "Max price impact", "Caps executable size from the depth probe", "bps")}
            {riskField("minLiquidityUsd", "Minimum pool liquidity", "Thinner pools are rejected", "USD")}
            {riskField("maxTop10Pct", "Max top 10 holder share", "Concentration warning threshold", "%")}
            {riskField("minAgeHours", "Minimum token age", "Younger tokens can never be Actionable, however clean they look", "hours")}
            {!locked && <div><button className="btn primary" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save risk policy"}</button></div>}
          </>
        ) : (
          <div className="skeleton" style={{ height: 200 }} />
        )}
      </Section>

      <Section title="Automation" sub="Autonomous mode runs the Scout on a schedule, researches the strongest candidates and scores every past signal against what actually happened.">
        {locked && <div className="muted" style={{ fontSize: 13 }}>Automation is shared by everyone using this server, so only the person running it can change it.</div>}
        <Field label="Cycle interval" hint="Between 1 and 60 minutes">
          <div className="seg">
            {[["120", "2 min"], ["300", "5 min"], ["900", "15 min"], ["3600", "1 h"]].map(([v, l]) => <button key={v} className={interval === v ? "on" : ""} disabled={locked} onClick={() => setIntervalSec(v)}>{l}</button>)}
          </div>
        </Field>
        {!locked && <div><button className="btn" onClick={save}>Save automation</button></div>}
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
