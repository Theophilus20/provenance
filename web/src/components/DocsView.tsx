import { useEffect, type ReactNode } from "react";
import { go, useStore } from "../lib/store";
import { startTour } from "./Tour";

interface Section {
  id: string;
  title: string;
  body: ReactNode;
}

const Step = ({ n, title, children }: { n: number; title: string; children: ReactNode }) => (
  <div className="doc-step">
    <span className="doc-n">{n}</span>
    <div>
      <b>{title}</b>
      <div className="muted">{children}</div>
    </div>
  </div>
);

const SECTIONS: Section[] = [
  {
    id: "overview",
    title: "What Provenance does",
    body: (
      <>
        <p>Provenance is a team of AI agents that researches long tail Solana tokens before you trade them. You ask in plain words, the agents pull live market, onchain and trading data, check the token for scam patterns, read its chart, and file a verdict: Actionable, Watch or Rejected.</p>
        <p>Every number in a verdict links back to the exact source it came from, so you can check the work yourself instead of trusting a black box.</p>
        <div className="doc-callout">Provenance is a research tool. It is not financial advice and it can be wrong. New tokens are risky, so only trade what you can afford to lose.</div>
      </>
    ),
  },
  {
    id: "quickstart",
    title: "Quick start",
    body: (
      <>
        <Step n={1} title="Search or dispatch a mission">Type a token symbol, contract address or pool in the search bar, or give the agents a mission such as “Find new launches from the last 24h”.</Step>
        <Step n={2} title="Watch the agents work">The Situation Room on Agent HQ shows each agent going to the data source it is querying. Evidence lands on the verdict desk as it arrives.</Step>
        <Step n={3} title="Read the verdict">Open the token page. Start with the Safety gate on the Risk tab, then the research memo, the chart reading and the order flow.</Step>
        <Step n={4} title="Trade from your own wallet">Connect a Solana wallet and buy from the Trade tab. The live price is rechecked before your wallet shows the transaction, and you approve every step.</Step>
      </>
    ),
  },
  {
    id: "agents",
    title: "The agents",
    body: (
      <div className="doc-grid">
        {[
          ["Scout", "Finds the token and its most liquid real pool, and discovers new and trending launches."],
          ["Chartist", "Reads up to six chart timeframes, labels the market type and tests twelve named strategies on the token's own history."],
          ["Sentinel", "Checks mint and freeze powers onchain, who holds the supply, and cross checks CoinGecko against the chain."],
          ["Flow", "Reads the trade tape, buyers against sellers, whale trades and live trades from the streaming feed."],
          ["Narrative", "Adds market context: trending lists, categories, news, AI insights and market mood."],
          ["Executor", "Gets real Jupiter quotes at several sizes, runs a sell test and sizes positions within your limits."],
          ["Arbiter", "Weighs every signal, runs the safety gate and writes the research memo with the Reasoning Core."],
          ["Auditor", "Scores past calls against what really happened and adjusts how much each agent is trusted."],
        ].map(([name, text]) => (
          <div key={name} className="doc-card">
            <b>{name}</b>
            <span className="muted">{text}</span>
          </div>
        ))}
      </div>
    ),
  },
  {
    id: "safety",
    title: "The safety gate",
    body: (
      <>
        <p>A token is only Actionable when every one of these checks is proven. Unknown counts as not proven, so a token with missing data can never be a buy call.</p>
        <ul className="doc-list">
          <li><b>Mint and freeze powers.</b> Decoded from the mint account onchain: nobody can create more tokens or freeze holders.</li>
          <li><b>Holder spread.</b> Balances are split into personal wallets and program accounts (pools, launchpad curves, vaults). One wallet holding 20% or more, or the top ten wallets holding half the supply, blocks the token.</li>
          <li><b>Sell test.</b> The agents quote a buy and then quote selling those exact tokens back. No way to sell, or a large loss on the round trip, blocks the token.</li>
          <li><b>Real sellers.</b> A crowd of buyers with almost nobody selling is a classic trap pattern and blocks the token.</li>
          <li><b>Trading history.</b> Tokens younger than your minimum age (6 hours by default) can be watched but never called Actionable.</li>
          <li><b>Liquidity.</b> The pool must hold enough to get out.</li>
        </ul>
        <p>When CoinGecko has no holder data yet, the Sentinel reads every token account of the mint straight from the chain.</p>
      </>
    ),
  },
  {
    id: "verdict",
    title: "How a verdict is formed",
    body: (
      <>
        <p>Each agent scores its own area from −1 (bearish) to +1 (bullish): trend, momentum, structure, flow, liquidity, holders, security, narrative and relative strength. The Arbiter combines them with weights the Auditor learns from real outcomes.</p>
        <p>Confidence falls when data is missing, when agents disagree, or when safety checks are not proven. Any blocking risk flag rejects the token outright, whatever the chart says.</p>
        <p>The research memo is written by the Reasoning Core and then fact checked: every number in it must match the evidence it cites, or the claim is marked unverified.</p>
      </>
    ),
  },
  {
    id: "chart",
    title: "Chart reading and the strategy desk",
    body: (
      <>
        <p>The Chartist reads indicators, market structure, support and resistance, volume profile and chart patterns on each timeframe. Signals only come from completed candles, so a half formed candle never fakes a pattern.</p>
        <p>The strategy desk replays twelve strategies, such as trend pullbacks, breakouts, squeeze releases and liquidity sweeps, over the token's own history. A strategy only influences the read if it has actually worked on that chart. Higher timeframes outrank lower ones, so a short term call against the daily trend counts half.</p>
        <p>On the live chart, small agents walk the candles, mark levels and call out new setups as trades stream in.</p>
      </>
    ),
  },
  {
    id: "missions",
    title: "Missions, Launch Radar and patrols",
    body: (
      <>
        <p><b>Missions</b> turn a plain request into a plan the agents carry out, such as researching a token, comparing two, or patrolling pools that match your rules.</p>
        <p><b>Launch Radar</b> sweeps newly launched pools, screens each one for scam patterns and grades it from A to F. A grade is a reason to look closer, not a reason to buy.</p>
        <p><b>Autonomous patrol</b> is yours alone. It runs on a schedule you choose, researches the strongest new candidates with your own risk limits and files every round in your Missions. Turn it on or off from the Missions page. It pauses by itself if you are away for two hours.</p>
      </>
    ),
  },
  {
    id: "solana",
    title: "Wallets, trading and Solana",
    body: (
      <>
        <p>Provenance never holds keys. Connect Phantom, Solflare, Backpack or any wallet that supports the Wallet Standard; on mobile the wallet app opens directly.</p>
        <p>Pay with SOL, USDC or USDT: you choose the amount in dollars and SOL is converted at its live price. Trades are routed through Jupiter. Before your wallet sees a transaction, the live quote is rechecked against CoinGecko's price, and trades on research older than 30 minutes are refused.</p>
        <p>Every verdict can also be shared as a Solana Action (Blink), and treasuries can draft a Squads multisig proposal instead of trading directly.</p>
      </>
    ),
  },
  {
    id: "data",
    title: "Where the data comes from",
    body: (
      <ul className="doc-list">
        <li><b>CoinGecko.</b> Prices, pools, candles, trades, holders, trending lists, categories, news and insights, plus a live streaming feed of trades and candles.</li>
        <li><b>Solana.</b> Mint accounts, token accounts and holder balances read directly from the chain.</li>
        <li><b>Jupiter.</b> Real executable quotes for buying and selling.</li>
        <li><b>Reasoning Core.</b> An AI model that writes the research memo and plans missions, always grounded in the evidence above.</li>
      </ul>
    ),
  },
  {
    id: "record",
    title: "Track record and settings",
    body: (
      <>
        <p>Every verdict is scored against the real price path after 1 hour, 4 hours, 24 hours and 7 days. Results are stored in a tamper proof log and shown on the Track record page.</p>
        <p>In Settings you can change your own risk limits (position size, minimum liquidity, maximum price gap, minimum token age), your patrol schedule, chart preferences, theme and language. Everything is saved in your browser and applies only to you. A safety floor stops limits being loosened too far.</p>
      </>
    ),
  },
  {
    id: "faq",
    title: "Questions",
    body: (
      <div className="doc-faq">
        <details><summary>Why does a token say n/a for a field?</summary><p>The source had no value yet, usually because the token is minutes old. Provenance shows n/a instead of guessing, and a missing safety field keeps the token at Watch.</p></details>
        <details><summary>Can Provenance guarantee a token is safe?</summary><p>No tool can. The agents check the known scam patterns and refuse to call a token Actionable until they can prove the checks, but new tricks appear all the time.</p></details>
        <details><summary>Why was a token Rejected when the chart looks great?</summary><p>A blocking risk flag, such as one wallet holding most of the supply or no way to sell, overrides every chart signal.</p></details>
        <details><summary>Does Provenance trade on its own?</summary><p>No. It researches and suggests. Every transaction is built for your wallet and only happens if you approve it.</p></details>
      </div>
    ),
  },
];

/** Docs: every section is its own page (#/docs/<section>), with a sidebar and previous / next links. */
export default function DocsView() {
  const route = useStore((s) => s.route);
  const setWalletModal = useStore((s) => s.setWalletModal);
  const idx = Math.max(0, SECTIONS.findIndex((x) => x.id === route.arg));
  const sec = SECTIONS[idx];
  const prev = SECTIONS[idx - 1];
  const next = SECTIONS[idx + 1];
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [idx]);
  return (
    <div className="docs">
      <aside className="docs-nav">
        <div className="eyebrow" style={{ marginBottom: 8 }}>Documentation</div>
        {SECTIONS.map((x, i) => (
          <a key={x.id} className={i === idx ? "on" : ""} onClick={() => go("docs", x.id)}>
            <span className="docs-num num">{String(i + 1).padStart(2, "0")}</span>
            {x.title}
          </a>
        ))}
        <div className="divider" />
        <button className="btn sm" style={{ width: "100%" }} onClick={() => startTour()}>Take the guided tour</button>
      </aside>
      <article className="docs-body">
        <div className="docs-crumb">
          <a onClick={() => go("docs")}>Docs</a> <span>›</span> <span>{sec.title}</span>
        </div>
        {/* phones get a section picker instead of the sidebar */}
        <select className="docs-select field" value={sec.id} onChange={(e) => go("docs", e.target.value)} aria-label="Choose a section">
          {SECTIONS.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
        </select>
        <h1 className="page-title">{sec.title}</h1>
        {idx === 0 && (
          <div className="docs-actions">
            <button className="btn primary" onClick={() => go("hq")}>Open Agent HQ</button>
            <button className="btn" onClick={() => setWalletModal(true)}>Connect a wallet</button>
            <button className="btn" onClick={() => startTour()}>Start the tour</button>
          </div>
        )}
        <section className="doc-section">{sec.body}</section>
        <nav className="docs-pager">
          {prev ? (
            <button className="docs-page prev" onClick={() => go("docs", prev.id)}>
              <span className="muted">Previous</span>
              <b>← {prev.title}</b>
            </button>
          ) : <span />}
          {next ? (
            <button className="docs-page next" onClick={() => go("docs", next.id)}>
              <span className="muted">Next</span>
              <b>{next.title} →</b>
            </button>
          ) : <span />}
        </nav>
      </article>
    </div>
  );
}
