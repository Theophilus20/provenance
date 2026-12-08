import { useEffect, useRef, useState } from "react";
import CgCredit from "./CgCredit";
import { useI18n } from "../lib/i18n";
import { go, runAnalysis, useStore, type Page } from "../lib/store";
import { disconnect } from "../lib/wallet";
import { pct, price, short, tone, usd } from "../lib/format";

export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden>
      <circle cx="24" cy="24" r="24" fill="#2F55F4" />
      <path d="M9.5 19.5 12.6 8.4l6.6 5.2c1.6-.5 3.1-.7 4.8-.7s3.2.2 4.8.7l6.6-5.2 3.1 11.1c1.5 2.4 2.3 5.2 2.3 8.1C40.8 36.6 33.3 43 24 43S7.2 36.6 7.2 27.6c0-2.9.8-5.7 2.3-8.1Z" fill="#0F1C70" />
      <path d="M24 17.2c-1.4 2.6-3.9 4-6.6 4s-4.7-1-6.2-2.7c-.9 2-1.4 4.3-1.4 6.6 0 8 6.3 13.9 14.2 13.9s14.2-5.9 14.2-13.9c0-2.3-.5-4.6-1.4-6.6-1.5 1.7-3.5 2.7-6.2 2.7s-5.2-1.4-6.6-4Z" fill="#1E36B8" />
      <circle cx="17.6" cy="25" r="6.6" fill="#fff" />
      <circle cx="30.4" cy="25" r="6.6" fill="#fff" />
      <circle cx="18.6" cy="25.6" r="3.3" fill="#0E1525" />
      <circle cx="31.4" cy="25.6" r="3.3" fill="#0E1525" />
      <circle cx="17.3" cy="23.9" r="1.15" fill="#fff" />
      <circle cx="30.1" cy="23.9" r="1.15" fill="#fff" />
      <path d="M21.9 31.2h4.2L24 35.4Z" fill="#F2B544" />
    </svg>
  );
}

const Sun = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
);
const Moon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a7 7 0 1 0 10.5 10.5Z" /></svg>
);

function StatsStrip() {
  const m = useStore((s) => s.market);
  const health = useStore((s) => s.health);
  const g = m?.global;
  const sol = m?.prices?.solana;
  const ws = health?.stream;
  return (
    <div className="stats-strip">
      <div className="container">
        <span>Market cap: <b>{usd(g?.totalMcap)}</b> <span className={`chg ${tone(g?.mcapChg24h)}`}>{pct(g?.mcapChg24h, 1)}</span></span>
        <span className="hide-sm">24h vol: <b>{usd(g?.totalVol)}</b></span>
        <span className="hide-sm">BTC dominance: <b>{g?.btcDom ? `${g.btcDom.toFixed(1)}%` : "n/a"}</b></span>
        <span>SOL: <b>{price(sol?.usd)}</b> <span className={`chg ${tone(sol?.usd_24h_change)}`}>{pct(sol?.usd_24h_change, 1)}</span></span>
        <span className="sep hide-sm" />
        <span className="hide-sm">Solana slot <b>{health?.solana?.slot ? health.solana.slot.toLocaleString() : "n/a"}</b>{health?.solana?.tps ? ` · ${Math.round(health.solana.tps).toLocaleString()} TPS` : ""}</span>
        <div className="right">
          <CgCredit className="hide-sm" />
          <span className="hide-sm" title="Prices and trades update live">
            <span className={`dot ${ws?.connected || ws?.mode ? "on pulse" : ""}`} style={{ marginRight: 6 }} />
            Live
          </span>
        </div>
      </div>
    </div>
  );
}

const NAV: { page: Page; label: string }[] = [
  { page: "hq", label: "Agent HQ" },
  { page: "missions", label: "Missions" },
  { page: "launches", label: "Launch Radar" },
  { page: "record", label: "Track record" },
  { page: "treasury", label: "Treasury" },
];

export default function Header() {
  const route = useStore((s) => s.route);
  const theme = useStore((s) => s.theme);
  const toggleTheme = useStore((s) => s.toggleTheme);
  const wallet = useStore((s) => s.wallet);
  const setWallet = useStore((s) => s.setWallet);
  const setWalletModal = useStore((s) => s.setWalletModal);
  const loading = useStore((s) => s.signalLoading);
  const [q, setQ] = useState("");
  const lang = useI18n((s) => s.lang);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.key === "/" && document.activeElement?.tagName !== "INPUT" && document.activeElement?.tagName !== "TEXTAREA") || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
  return (
    <>
      <StatsStrip />
      <header className="header">
        <div className="container">
          <div className="logo" onClick={() => go("hq")}>
            <Logo />
            <span data-notranslate>provenance</span>
          </div>
          <nav className="nav">
            {NAV.map((n) => (
              <a key={n.page} className={route.page === n.page ? "on" : ""} onClick={() => go(n.page)} data-tour={`nav-${n.page}`} title={n.label}>
                <span className="nav-label">{n.label}</span>
                {n.page === "hq" && loading && <span className="live-dot" />}
              </a>
            ))}
          </nav>
          <form
            className="search"
            data-tour="search"
            onSubmit={(e) => {
              e.preventDefault();
              if (q.trim()) {
                void runAnalysis(q.trim());
                setQ("");
                input.current?.blur();
              }
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ color: "var(--faint)", flex: "none" }}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Research a token, mint or pool" spellCheck={false} />
            <span className="kbd">/</span>
          </form>
          <button className="icon-btn lang-btn" onClick={() => useI18n.getState().setPicker(true)} title="Language" aria-label="Language" data-tour="lang">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></svg>
            <span className="lang-tag" data-notranslate>{lang === "en" ? "EN" : lang.toUpperCase()}</span>
          </button>
          <button className={`icon-btn ${route.page === "settings" ? "on" : ""}`} onClick={() => go("settings")} title="Settings" aria-label="Settings" data-tour="settings">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></svg>
          </button>
          <button className="icon-btn" onClick={toggleTheme} title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"} aria-label="Toggle theme">
            {theme === "dark" ? <Sun /> : <Moon />}
          </button>
          {wallet ? (
            <button className="btn" onClick={async () => (await disconnect(), setWallet(null))} title="Disconnect">
              <span className="dot on" /> {short(wallet)}
            </button>
          ) : (
            <button
              className="btn primary"
              data-tour="wallet"
              onClick={() => setWalletModal(true)}
              title="Connect a Solana wallet"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a2 2 0 0 1 2 2v3m0 4v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5" /><path d="M21 12h-4a2 2 0 0 0 0 4h4z" /></svg>
              <span className="hide-sm">Connect wallet</span>
            </button>
          )}
        </div>
      </header>
    </>
  );
}
