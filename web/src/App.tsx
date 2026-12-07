import { useEffect } from "react";
import { api, connectEvents, go, useStore, type Page } from "./lib/store";
import Header from "./components/Header";
import SourceDrawer from "./components/SourceDrawer";
import Home from "./components/Home";
import MissionsView from "./components/MissionsView";
import TokenView from "./components/AnalysisView";
import TrackRecordView from "./components/TrackRecordView";
import TreasuryView from "./components/TreasuryView";
import SettingsView from "./components/SettingsView";
import WalletModal from "./components/WalletModal";
import LaunchRadar from "./components/LaunchRadar";
import DocsView from "./components/DocsView";
import Footer from "./components/Footer";
import LegalView from "./components/LegalView";
import Tour from "./components/Tour";
import LanguagePicker, { TranslatingChip } from "./components/LanguagePicker";

export default function App() {
  const route = useStore((s) => s.route);
  const toast = useStore((s) => s.toast);
  const setHealth = useStore((s) => s.setHealth);
  const setMarket = useStore((s) => s.setMarket);

  useEffect(() => connectEvents(), []);
  useEffect(() => {
    const h = () => api("/api/health").then(setHealth).catch(() => {});
    const m = () => api("/api/market").then(setMarket).catch(() => {});
    h();
    m();
    const a = setInterval(h, 15_000);
    const b = setInterval(m, 90_000);
    return () => (clearInterval(a), clearInterval(b));
  }, [setHealth, setMarket]);
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [route.page, route.arg]);

  return (
    <>
      <Header />
      <main className="container page">
        {route.page === "hq" && <Home />}
        {route.page === "token" && <TokenView />}
        {route.page === "missions" && <MissionsView />}
        {route.page === "launches" && <LaunchRadar />}
        {route.page === "record" && <TrackRecordView />}
        {route.page === "treasury" && <TreasuryView />}
        {route.page === "settings" && <SettingsView />}
        {route.page === "docs" && <DocsView />}
        {route.page === "legal" && <LegalView />}
      </main>
      <Footer />
      <nav className="mobile-nav">
        {([
          ["hq", "HQ", "M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"],
          ["missions", "Missions", "M4 12h12M12 6l6 6-6 6"],
          ["launches", "Launches", "M12 2v4M12 18v4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M2 12h4M18 12h4M4.9 19.1l2.8-2.8M16.3 7.7l2.8-2.8"],
          ["record", "Record", "M4 19V5M4 19h16M8 15l4-4 3 3 5-6"],
          ["settings", "Settings", "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"],
        ] as [Page, string, string][]).map(([p, label, d]) => (
          <button key={p} className={route.page === p ? "on" : ""} onClick={() => go(p)} data-tour={p === "settings" ? "settings" : `nav-${p}`}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
            <span>{label}</span>
          </button>
        ))}
      </nav>
      <SourceDrawer />
      <WalletModal />
      <LanguagePicker />
      <TranslatingChip />
      <Tour />
      {toast && <div className="toast">{toast}</div>}
    </>
  );
}
