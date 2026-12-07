import { go, type Page } from "../lib/store";
import { startTour } from "./Tour";
import { Logo } from "./Header";

/** Social profiles: set VITE_SOCIAL_X, VITE_SOCIAL_INSTAGRAM and VITE_SOCIAL_TELEGRAM in .env to point at your accounts. */
const env = (import.meta as any).env ?? {};
const SOCIALS = [
  { name: "X", url: env.VITE_SOCIAL_X || "https://x.com", path: "M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.78L17.75 3Zm-1.08 16.2h1.7L7.4 4.73H5.58L16.67 19.2Z" },
  {
    name: "Instagram",
    url: env.VITE_SOCIAL_INSTAGRAM || "https://instagram.com",
    path: "M12 7.3a4.7 4.7 0 1 0 0 9.4 4.7 4.7 0 0 0 0-9.4Zm0 7.75a3.05 3.05 0 1 1 0-6.1 3.05 3.05 0 0 1 0 6.1Zm5.98-7.94a1.1 1.1 0 1 1-2.2 0 1.1 1.1 0 0 1 2.2 0ZM21.1 8.2c-.06-1.43-.38-2.7-1.43-3.74C18.63 3.42 17.37 3.1 15.94 3.03 14.47 2.95 9.53 2.95 8.06 3.03c-1.43.07-2.7.39-3.74 1.43S2.94 6.77 2.87 8.2c-.08 1.47-.08 6.41 0 7.88.07 1.43.39 2.7 1.43 3.74 1.05 1.04 2.31 1.37 3.74 1.43 1.47.09 6.41.09 7.88 0 1.43-.06 2.7-.39 3.74-1.43 1.04-1.04 1.37-2.31 1.43-3.74.09-1.47.09-6.4 0-7.88Zm-1.9 9.46a3.03 3.03 0 0 1-1.7 1.7c-1.18.47-3.98.36-5.28.36s-4.11.1-5.28-.36a3.03 3.03 0 0 1-1.7-1.7c-.47-1.18-.36-3.98-.36-5.28s-.1-4.11.36-5.28a3.03 3.03 0 0 1 1.7-1.7c1.18-.47 3.98-.36 5.28-.36s4.11-.1 5.28.36a3.03 3.03 0 0 1 1.7 1.7c.47 1.18.36 3.98.36 5.28s.11 4.11-.36 5.28Z",
  },
  { name: "Telegram", url: env.VITE_SOCIAL_TELEGRAM || "https://t.me", path: "M21.94 4.3 18.9 19.04c-.23 1.02-.83 1.27-1.69.79l-4.66-3.44-2.25 2.17c-.25.25-.46.46-.94.46l.34-4.76 8.66-7.82c.38-.34-.08-.53-.58-.19L7.07 13.06 2.46 11.6c-1-.31-1.02-1 .21-1.48l18-6.94c.84-.3 1.57.2 1.27 1.12Z" },
];

const COLS: { title: string; links: { label: string; go?: [Page, string?]; action?: () => void; href?: string; tour?: string }[] }[] = [
  {
    title: "Product",
    links: [
      { label: "Agent HQ", go: ["hq"] },
      { label: "Missions", go: ["missions"] },
      { label: "Launch Radar", go: ["launches"] },
      { label: "Track record", go: ["record"] },
      { label: "Treasury", go: ["treasury"] },
    ],
  },
  {
    title: "Resources",
    links: [
      { label: "Docs", go: ["docs"], tour: "nav-docs" },
      { label: "The safety gate", go: ["docs", "safety"] },
      { label: "Where the data comes from", go: ["docs", "data"] },
      { label: "Guided tour", action: () => startTour() },
      { label: "Settings", go: ["settings"] },
    ],
  },
  {
    title: "Legal",
    links: [
      { label: "Terms of use", go: ["legal", "terms"] },
      { label: "Privacy", go: ["legal", "privacy"] },
      { label: "Risk disclosure", go: ["legal", "risk"] },
      { label: "Attributions", go: ["legal", "attributions"] },
    ],
  },
];

export default function Footer() {
  const year = new Date().getFullYear();
  return (
    <footer className="site-footer">
      <div className="container footer-grid">
        <div className="footer-brand">
          <div className="logo" onClick={() => go("hq")}>
            <Logo size={30} />
            <span data-notranslate>provenance</span>
          </div>
          <p>AI agents that research the Solana long tail before you trade. Every number links to its source.</p>
          <div className="socials">
            {SOCIALS.map((s) => (
              <a key={s.name} href={s.url} target="_blank" rel="noreferrer" aria-label={s.name} title={s.name}>
                <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                  <path d={s.path} />
                </svg>
              </a>
            ))}
          </div>
        </div>
        {COLS.map((c) => (
          <div key={c.title} className="footer-col">
            <div className="footer-h">{c.title}</div>
            {c.links.map((l) =>
              l.href ? (
                <a key={l.label} href={l.href} target="_blank" rel="noreferrer">{l.label}</a>
              ) : (
                <a key={l.label} data-tour={l.tour} onClick={() => (l.action ? l.action() : go(l.go![0], l.go![1]))}>{l.label}</a>
              ),
            )}
          </div>
        ))}
      </div>
      <div className="footer-bottom">
        <div className="container">
          <span>© {year} Provenance. All rights reserved.</span>
          <span className="footer-credits">
            Market and onchain data by{" "}
            <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer" className="cg">CoinGecko</a> · Execution by Jupiter · Built on Solana
          </span>
          <span>Research only, not financial advice.</span>
        </div>
      </div>
    </footer>
  );
}
