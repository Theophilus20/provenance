import { useEffect, type ReactNode } from "react";
import { go, useStore } from "../lib/store";

/** Terms, privacy, risk disclosure and attributions, written in plain language. */
const PAGES: { id: string; title: string; updated: string; body: ReactNode }[] = [
  {
    id: "terms",
    title: "Terms of use",
    updated: "December 2026",
    body: (
      <>
        <p>By using Provenance you agree to these terms. If you do not agree, please do not use the service.</p>
        <h3>What Provenance is</h3>
        <p>Provenance is a research tool. Its agents collect public market and onchain data, analyse it and present a verdict with the evidence behind it. It does not manage money, hold funds or keys, or trade on your behalf.</p>
        <h3>Not financial advice</h3>
        <p>Nothing on Provenance is financial, investment, legal or tax advice, or a recommendation to buy or sell anything. Verdicts can be wrong, data can be late or incomplete, and new tokens can lose all their value quickly. You are solely responsible for your decisions.</p>
        <h3>Your wallet and transactions</h3>
        <p>Trades are built for your own wallet and only happen if you approve them there. Transactions on Solana are final. Provenance cannot reverse, cancel or refund a transaction.</p>
        <h3>Acceptable use</h3>
        <p>Do not use Provenance to break the law, to manipulate markets, to overload or attack the service, or to scrape it at a rate that harms other users.</p>
        <h3>Availability</h3>
        <p>The service is provided as is, without warranties. Features may change or stop, and third party data sources may be unavailable at times.</p>
        <h3>Liability</h3>
        <p>To the extent the law allows, Provenance is not liable for losses arising from your use of the service, including trading losses or losses from data that turned out to be inaccurate.</p>
        <h3>Changes</h3>
        <p>These terms may be updated. Continued use after an update means you accept the new terms.</p>
      </>
    ),
  },
  {
    id: "privacy",
    title: "Privacy",
    updated: "December 2026",
    body: (
      <>
        <p>Provenance is designed to need as little personal data as possible.</p>
        <h3>What we do not collect</h3>
        <p>No account, email address, name or password is needed. Provenance never sees or stores your private keys or seed phrase; they stay in your wallet.</p>
        <h3>What is processed</h3>
        <ul className="doc-list">
          <li><b>Your public wallet address</b>, while connected, to build transactions you ask for and to check a treasury you enter.</li>
          <li><b>Research requests</b> (the tokens and missions you ask about) and the verdicts, kept so the track record can score them later.</li>
          <li><b>Your connection's address</b>, held in memory for about a minute to apply fair use limits, never stored.</li>
          <li><b>A random browser id</b>, created in your browser and not linked to you, so your research and missions are shown only to you.</li>
          <li><b>Preferences</b> such as theme, language and time filters, saved in your own browser.</li>
        </ul>
        <h3>What other visitors can see</h3>
        <p>Nothing. Your research, verdicts, track record, Launch Radar results, missions, patrol, limits, wallet and preferences are shown only in your own browser. If you share a verdict link or a Blink, the people you send it to can open that one verdict.</p>
        <h3>Third parties</h3>
        <p>To do its work Provenance sends requests to CoinGecko (market and onchain data), the Solana network, Jupiter (trade quotes and swaps), a translation service for interface text, and an AI model provider for research memos. These requests contain token addresses and market data, not personal details.</p>
        <h3>Your choices</h3>
        <p>You can disconnect your wallet at any time and clear local preferences from Settings.</p>
      </>
    ),
  },
  {
    id: "risk",
    title: "Risk disclosure",
    updated: "December 2026",
    body: (
      <>
        <p>Trading crypto assets, and especially newly launched long tail tokens, carries a high risk of loss.</p>
        <ul className="doc-list">
          <li><b>Scams are common.</b> Tokens can be built to trap buyers: concentrated supply, blocked selling, hidden taxes or pulled liquidity. The safety gate checks for these patterns but cannot catch every new trick.</li>
          <li><b>Prices move fast.</b> A token can fall to nearly zero within minutes. Research older than a few minutes may no longer describe the token.</li>
          <li><b>Liquidity can vanish.</b> Thin pools can make it impossible to sell at the price you expect, or at all.</li>
          <li><b>Data can be wrong.</b> Sources can be delayed, incomplete or inconsistent. Provenance shows where every number comes from so you can check it.</li>
          <li><b>Transactions are final.</b> Once your wallet sends a transaction, it cannot be undone.</li>
        </ul>
        <p>Only trade what you can afford to lose entirely, and never rely on a single verdict.</p>
      </>
    ),
  },
  {
    id: "attributions",
    title: "Attributions",
    updated: "December 2026",
    body: (
      <>
        <p>Market and onchain data is provided by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko</a>. Trade routing and quotes by Jupiter. Built on the Solana network.</p>
        <p>Wallet names, logos and other trademarks belong to their respective owners and are used only to identify those wallets.</p>
      </>
    ),
  },
];

export default function LegalView() {
  const route = useStore((s) => s.route);
  const page = PAGES.find((p) => p.id === route.arg) ?? PAGES[0];
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [page.id]);
  return (
    <div className="docs">
      <aside className="docs-nav">
        <div className="eyebrow" style={{ marginBottom: 8 }}>Legal</div>
        {PAGES.map((p) => (
          <a key={p.id} className={p.id === page.id ? "on" : ""} onClick={() => go("legal", p.id)}>{p.title}</a>
        ))}
      </aside>
      <article className="docs-body legal">
        <select className="docs-select field" value={page.id} onChange={(e) => go("legal", e.target.value)} aria-label="Choose a page">
          {PAGES.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
        </select>
        <h1 className="page-title">{page.title}</h1>
        <div className="muted" style={{ fontSize: 13, marginBottom: 18 }}>Last updated {page.updated}</div>
        <section className="doc-section">{page.body}</section>
      </article>
    </div>
  );
}
