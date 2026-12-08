<div align="center">

# Provenance

**AI agents that research the Solana long tail, where every number links to its source.**

[![License: MIT](https://img.shields.io/badge/license-MIT-2f6feb.svg)](LICENSE)
![Node 22.13+](https://img.shields.io/badge/node-22.13%2B-3c873a.svg)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178c6.svg)
![Solana](https://img.shields.io/badge/Solana-mainnet-9945ff.svg)
![Data by CoinGecko](https://img.shields.io/badge/data-CoinGecko-8dc63f.svg)
![npm audit](https://img.shields.io/badge/npm%20audit-0%20vulnerabilities-3c873a.svg)

**[Live app](https://provenance-neon-alpha.vercel.app)** · [Quick start](#quick-start) · [Deploy](docs/DEPLOYMENT.md) · [API](docs/API.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

![The agents at work in the Situation Room](docs/screenshots/agents-at-work.gif)

</div>

Provenance is a team of eight AI agents that research Solana tokens with CoinGecko market and onchain data, Solana RPC and Jupiter. You give them a mission in plain words, such as *Research BONK*, *Find new launches from the last 24h* or *Patrol new pools over $50k liquidity*. They split the work, pull live data, read the charts, check the token onchain, test whether it can really be sold, and file a verdict. Every figure in that verdict links back to the exact API response it came from.

> **Research only, not financial advice.** Provenance can be wrong. Never trade more than you can afford to lose.

## Contents

- [The problem](#the-problem)
- [Features](#features)
- [3 minute demo](#3-minute-demo)
- [How it works](#how-it-works)
- [The agents](#the-agents)
- [The safety gate](#the-safety-gate)
- [How CoinGecko is used](#how-coingecko-is-used)
- [How Solana is used](#how-solana-is-used)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Deployment](#deployment)
- [Scripts](#scripts)
- [Project structure](#project-structure)
- [Privacy: everything is private to your browser](#privacy-everything-is-private-to-your-browser)
- [Security](#security)
- [Languages and accessibility](#languages-and-accessibility)
- [Troubleshooting](#troubleshooting)
- [FAQ](#faq)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License and attribution](#license-and-attribution)

## The problem

Long tail Solana traders see a new token climbing and have minutes to decide. Most new tokens are traps: one wallet holding most of the supply, nobody able to sell, liquidity that disappears, or a copycat name. Checking all of that by hand takes longer than the opportunity lasts.

Provenance runs the checks a careful trader would do in about a minute: holders read onchain, a real sell test, chart history on six timeframes, order flow, and the real executable price. It **fails closed**: it refuses to call a token Actionable until every safety check is proven, and anything it cannot prove counts against the token.

## Features

| | |
|---|---|
| **Grounded by construction** | Agents produce evidence objects (value, source request, JSON path, timestamp, method). The memo writer may phrase things, but a verifier checks every number in every claim against the cited evidence and strikes anything unsupported. Click any underlined number to see its source. |
| **Fail closed safety gate** | Six checks must all be proven before a token can be Actionable. Unknown counts as not proven. [Details](#the-safety-gate). |
| **Real sell test** | Every token is bought and sold back on paper through Jupiter quotes. This answers the honeypot question even when CoinGecko has not analysed the token yet. |
| **Onchain holder analysis** | When CoinGecko has no holder data, the Sentinel reads every token account of the mint straight from the chain (SPL and Token 2022), separates real wallets from pools and programs, and detects lookalike wallet clusters. |
| **Full analysis** | Seven sections (safety, holders, exit, activity, chart, context, confidence) built straight from the agents' measurements, so the depth does not depend on the language model. |
| **Strategy desk** | Twelve named strategies replayed over each token's own history with a triple barrier test. Only strategies with a real track record on that chart move the score. Signals use completed candles only. |
| **The Situation Room** | A live view of the research. Agents walk to the data source they are querying and evidence cards fly into the verdict dossier. |
| **Agents on the chart** | The same agents appear on the live chart, drawing support and resistance, flagging patterns and calling breaks as candles stream in. |
| **Missions, not a chatbot** | A mission is a unit of work with a plan, steps by agent and a filed report. Everything you research is private to your browser. |
| **Your own autonomous patrol** | Every visitor can switch on a personal patrol that sweeps new pools on their schedule, researches the best candidate with their limits and files each round in their Missions. |
| **Personal risk limits** | Each visitor sets their own position cap, price gap, liquidity, holder share and minimum age. They apply only to that visitor, with a safety floor nobody can go below. |
| **Launch Radar** | Fresh Solana launches found across CoinGecko feeds, researched and graded A to F, with scam patterns flagged before anyone buys. |
| **It grades itself** | Every verdict is scored against the real price path at 1h, 4h, 24h and 7d. Outcomes update each signal family's learned weight, and calibration is shown. |
| **Trade with your wallet** | Pay with SOL, USDC or USDT through Jupiter. The live quote is rechecked against CoinGecko first, and a purchase is marked bought only after onchain confirmation. Blinks and Squads multisig proposals too. |
| **34 languages** | Instant switching, including agent messages, memos and canvas views. Token names and the brand are never translated, and the layout never mirrors. |
| **Docs and guided tour** | In app documentation with one page per section, a first run tour, legal pages, light and dark themes. |

## 3 minute demo

![Situation Room during a live mission](docs/screenshots/situation-room-live.png)

1. **Open the app.** A short guided tour starts on first visit (replay it from Docs or Settings). Pick a language with the globe button.
2. **Agent HQ.** Click a suggested mission such as *Research BONK* and watch the Situation Room: agents walk to CoinGecko, the Live Market Feed, the Solana node, Jupiter and the Reasoning Core as they work.
3. **Token page.** Open the verdict. Start with the **Safety gate** on the Risk tab, then the memo with fact checked claims, the **Full analysis**, the **Strategy desk** on Chart reading, and Order flow. Click any underlined number to see where it came from.
4. **Launch Radar.** Run it to see fresh launches graded A to F, with scam patterns flagged.
5. **Trade.** Connect Phantom or any Solana wallet and buy from the Trade tab with SOL, USDC or USDT. You approve every step in your wallet. Or open the verdict as a Blink.
6. **Track record.** Every call is scored against what really happened.

![Token page with agents reading the chart and the wallet picker](docs/screenshots/token-and-wallets.jpg)

## How it works

```mermaid
flowchart LR
  U[You: a mission or a token] --> O[Orchestrator]
  O --> SC[Scout]
  O --> CH[Chartist]
  O --> SE[Sentinel]
  O --> FL[Flow]
  O --> NA[Narrative]
  O --> EX[Executor]
  CG[(CoinGecko REST + WebSocket)] --> SC & CH & SE & FL & NA & EX
  SOL[(Solana RPC)] --> SE
  JUP[(Jupiter)] --> EX & SE
  SC & CH & SE & FL & NA & EX --> EV[Evidence with lineage]
  EV --> G{Safety gate}
  G --> AR[Arbiter: fuse, score, verdict]
  AR --> M[Memo + grounding verifier]
  M --> V[Verdict]
  V --> AU[Auditor: scores it later]
  AU -. learned weights .-> AR
```

1. **Resolve** the query to a Solana pool and mint.
2. **Gather**: six agents work in parallel, and every value they record becomes an evidence object tied to its source request.
3. **Gate**: the six safety checks are evaluated. Any failure or unknown blocks an Actionable call.
4. **Fuse**: the Arbiter combines nine signal families with weights learned from past outcomes into a score, a confidence and a verdict (Actionable, Watch or Rejected) with reasons.
5. **Explain**: the full analysis is built from measurements, then the memo is written and every number in it is verified against the evidence.
6. **Learn**: the Auditor scores the verdict at each horizon and updates the weights.

## The agents

| Agent | Job |
|---|---|
| **Scout** | Sweeps trending, new, top volume and megafilter feeds and ranks candidates. |
| **Chartist** | Reads 6 timeframes: EMA stack, RSI, MACD, ADX, Bollinger, ATR, VWAP, Supertrend, OBV, CMF, MFI, market structure (HH/HL, BOS, CHoCH), support and resistance zones, trendlines, volume profile, fair value gaps, liquidity sweeps, candlestick and chart patterns, divergences, and a self backtest of each active condition on the same pool. Runs the strategy desk. |
| **Sentinel** | Decodes the mint account onchain (authorities, Token 2022 extensions), cross checks CoinGecko, analyses holders onchain, concentration, dev wallet, holder growth, liquidity events and the sell test. |
| **Flow** | Transactions by window, buy share, unique buyers and sellers, volume acceleration, net taker flow, whale prints and smart money. |
| **Narrative** | CoinGecko AI insights, news, category rotation, trending, fear and greed, relative strength against SOL and the category. |
| **Executor** | Jupiter depth probe at $50, $250, $1k and $5k against CoinGecko's reference price, sizing within policy, and building swaps, Blinks and Squads proposals. |
| **Arbiter** | Fuses nine signal families with learned weights into a score, confidence and verdict, and writes the memo. |
| **Auditor** | Scores every past verdict against reality and updates the weights. |

## The safety gate

A token is **Actionable only when all six checks are proven**. A check that cannot be proven counts as not proven.

| Check | Proven when | Blocks when |
|---|---|---|
| **Mint powers** | Mint and freeze authority are renounced onchain, with no dangerous Token 2022 extensions | Live authorities, permanent delegate, transfer hooks, pausable or default frozen accounts |
| **Holder spread** | Real wallets (separated from pools and programs onchain) are spread out | One wallet holds 20% or more, the top 10 hold too much, or lookalike wallet clusters appear |
| **Sell test** | Tokens bought through Jupiter can be sold straight back at a reasonable cost | No sell route, or selling back loses too much |
| **Real sellers** | People are actually selling in the market | Almost nobody sells (a classic trap pattern) |
| **Age** | The token has traded for the minimum age (default 6 hours) | Too new to judge |
| **Liquidity** | The pool holds enough liquidity for the trade size | Thin or drained pool |

CoinGecko's honeypot flag is used when present; otherwise the sell test answers it. Each visitor's own risk limits (position cap, price gap limit, approval threshold, minimum liquidity and age) are enforced in code on the server before their research is judged or any transaction is built. A safety floor applies to everyone: minimum age at least 1 hour, liquidity at least $5,000, top 10 holder share at most 80%, price gap at most 5% and price impact at most 10%.

## How CoinGecko is used

CoinGecko is the primary intelligence layer. Provenance uses 40+ endpoints through a tiered client (Pro or Analyst, Demo, or keyless public with GeckoTerminal), with per request lineage, caching, request coalescing, rate limiting with back pressure, and plan gating. Endpoints a plan does not include are reported as gaps, never estimated.

| Need | Endpoints |
|---|---|
| Discovery | `/onchain/pools/megafilter`, `/onchain/networks/solana/trending_pools`, `/onchain/networks/solana/new_pools`, `/onchain/networks/solana/pools`, `/onchain/pools/trending_search`, `/onchain/search/pools`, `/coins/list/new`, `/onchain/tokens/info_recently_updated` |
| Pools and tokens | `/onchain/networks/solana/pools/{address}`, `/pools/multi`, `/tokens/{address}`, `/tokens/{address}/pools`, `/tokens/multi`, `/onchain/simple/networks/solana/token_price` |
| Security and holders | `/tokens/{address}/info` (GT score, mint and freeze authority, honeypot, holder distribution, dev holding, launchpad), `/top_holders`, `/holders_chart` |
| Charts and flow | `/pools/{pool}/ohlcv/{day,hour,minute}`, `/pools/{pool}/trades`, `/tokens/{token}/top_traders`, `/pools/{pool}/liquidity_events` |
| Market context | `/global`, `/simple/price`, `/search/trending`, `/coins/categories`, `/coins/{id}`, `/coins/{id}/contract/{address}`, `/global/fear_and_greed_chart`, `/insights`, `/news` |
| Treasury | `/onchain/wallets/{address}/balances`, `/wallets/{address}/pnl` |
| Real time | WebSocket `wss://stream.coingecko.com/v1`: `OnchainOHLCV` (G3), `OnchainTrade` (G2), `OnchainPoolStats` (G5), `OnchainSimpleTokenPrice` (G1). Without a paid key the same events come from REST polling. |

Click any underlined number in the app to see the request, timestamp, latency, JSON path and raw response. Following the [CoinGecko attribution guide](https://brand.coingecko.com/resources/attribution-guide), every place that shows CoinGecko data carries a linked credit next to it: the market strip, Market pulse, the token stats, the live chart, order flow, Launch Radar, Treasury and the track record.

## How Solana is used

- **Onchain truth:** mint accounts decoded directly from account bytes (SPL and Token 2022, including transfer fees, permanent delegate, transfer hooks, default frozen and pausable), a full holder scan with `getProgramAccounts`, an onchain address test that separates wallets from programs, slot and TPS.
- **Execution check:** Jupiter quotes at several sizes measure the real executable price and slippage against CoinGecko's reference. Large gaps block action.
- **Sell test:** a buy quote, then a quote to sell the same tokens straight back, measuring the round trip loss.
- **Wallets:** Phantom, Solflare, Backpack, OKX, Coinbase, Trust and any Wallet Standard wallet. On mobile, Provenance opens inside the wallet's in-app browser. Keys never leave the wallet.
- **Swaps:** pay with SOL, USDC or USDT. Built by Jupiter, rechecked against CoinGecko immediately before signing, capped by the risk policy, and confirmed with `getSignatureStatuses` before the app shows it as bought.
- **Solana Actions (Blinks):** `GET` and `POST /api/actions/trade` plus `/actions.json`, under the same policy gate.
- **Squads:** treasury proposals that create the vault transaction, the proposal and the member's approval. Funds move only after the multisig threshold approves.

## Quick start

### Requirements

- **Node.js 22.13 or newer** (Node 24 recommended; `.nvmrc` included). Provenance uses the built in `node:sqlite`.
- npm 10 or newer.
- Optional keys: CoinGecko (Pro, Analyst or Demo), OpenRouter, a private Solana RPC.

### Install and run

```bash
git clone https://github.com/Theophilus20/provenance.git
cd provenance
npm install
cp .env.example .env      # Windows: copy .env.example .env
npm run dev
```

Open **http://localhost:5173**. The API runs on port 8787.

On Windows you can also double click **`start.cmd`**. It installs dependencies on the first run, starts Provenance and opens your browser.

It runs with no keys at all, using CoinGecko's public API and GeckoTerminal with fewer data sources (every missing source is labelled). Add keys to `.env` for the full feature set.

### Production build locally

```bash
npm run build
npm start                 # serves the website and the API on http://localhost:8787
```

## Configuration

All settings come from environment variables in `.env` (never commit it). The most important ones:

| Variable | Purpose |
|---|---|
| `COINGECKO_PRO_API_KEY` | Analyst or Pro key. Unlocks megafilter, holders, top traders, liquidity events, insights, news and the WebSocket |
| `COINGECKO_DEMO_API_KEY` | Free Demo key, if you have no Pro key |
| `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | AI memos and mission planning. Any OpenRouter model; blank uses `openrouter/auto`. Without a key, memos are assembled from evidence |
| `OPENROUTER_TRANSLATE_MODEL` | Optional faster model used only for interface translation |
| `SOLANA_RPC_URL` | Your RPC. The public one works; a private one (Helius, Triton, QuickNode) makes holder scans faster |
| `JUPITER_API_KEY` | Higher Jupiter rate limits |
| `PUBLIC_BASE_URL` | Public address of the engine, used in Blink links (automatic on Railway) |
| `ADMIN_TOKEN` | Optional operator key for the server wide patrol API (`/api/watch`). Visitors never need it |
| `DATA_DIR` | Folder for the SQLite database (default `data`) |
| `TRUST_PROXY` | `1` behind a hosting proxy so rate limits see each visitor; `0` when exposed directly |
| `RISK_*` | Default risk limits for visitors who have not set their own |
| `VITE_API_BASE` | Only when the website is hosted apart from the engine (for example on Vercel) |
| `VITE_SOCIAL_X`, `VITE_SOCIAL_INSTAGRAM`, `VITE_SOCIAL_TELEGRAM` | Footer links, read at build time |

The full list with defaults is in [`.env.example`](.env.example) and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#environment-variables).

## Deployment

Provenance has two parts: the **website** (static files) and the **engine** (a Node.js server that stays running, keeps live streams and the CoinGecko WebSocket open, runs patrol timers and stores data in SQLite).

**Recommended: website on Vercel, engine on Railway.**

| Part | Host | Config in this repo |
|---|---|---|
| Website | Vercel | `vercel.json`; set `VITE_API_BASE` to the Railway address |
| Engine | Railway | `railway.json` and `Dockerfile`; add a volume at `/data` and your keys |

Vercel alone cannot run the engine, because it only runs short lived functions with no lasting disk. The engine also runs on Render (`render.yaml`), Fly.io or any Docker host, and the engine's own address serves the full app too.

Step by step instructions, every variable and troubleshooting: **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Starts the engine (with reload) and the website dev server |
| `npm run build` | Builds the website into `dist/` |
| `npm start` | Runs the engine and serves `dist/` |
| `npm test` | Runs the unit tests |
| `npm run typecheck` | Type checks the engine, website, scripts and tests |
| `npm run agent -- BONK` | Researches one token from the terminal and prints the verdict |
| `npm run evaluate` | Scores every past verdict whose horizon has passed |

### Tests

28 unit tests run on the built in Node test runner and cover indicators, the chart reader, the strategy desk, the grounding verifier, the mint decoder, the mission planner, holder analysis and the safety gate. CI (`.github/workflows/ci.yml`) runs type checking, tests, the build and `npm audit` on every push and pull request.

## Project structure

```
provenance/
├── server/                 the engine (Fastify, TypeScript)
│   ├── agents/             scout, chartist, sentinel, flow, narrative, executor,
│   │                       arbiter, auditor, launch radar, missions, holders, orchestrator
│   ├── coingecko/          tiered REST client with lineage, endpoint map, WebSocket hub
│   ├── solana/             mint decoder, holders, Jupiter quotes and swaps, Blinks, Squads
│   ├── ta/                 indicators, structure, patterns, chart reader, strategy desk
│   ├── reasoning/          OpenRouter client, memo writer, deep dive, grounding verifier
│   ├── store/              SQLite: signals, evaluations, weights, sources, audit log
│   ├── i18n.ts             cached interface translation
│   └── index.ts            routes, rate limits, streams
├── web/src/                the website (React 19, Vite, zustand)
│   ├── components/         HQ, Missions, Launch Radar, token page, track record,
│   │                       treasury, settings, docs, tour, legal, wallet picker
│   ├── lib/                state, formatting, translation, time filters, API address
│   └── pixel/              the Situation Room renderer
├── tests/                  unit tests
├── scripts/                command line tools
├── docs/                   deployment guide, API reference, screenshots
├── Dockerfile              engine image (Railway, Render, Fly.io, any Docker host)
├── railway.json            Railway config
├── render.yaml             Render blueprint
├── vercel.json             Vercel config for the website
└── start.cmd               Windows double click starter
```

## Privacy: everything is private to your browser

Every visitor has their own Provenance. Nothing one person researches appears for anyone else.

| Private to your browser |
|---|
| Your research, verdicts and their live agent activity |
| Your track record and the counters on Agent HQ |
| Your Launch Radar and Scout results |
| Your missions, autonomous patrol and its rounds |
| Your risk limits, language, theme, preferences and time filters |

Shared by everyone: only live market data from CoinGecko and the agents' learned weights, which hold no one's data. A verdict can be opened by others only if you share its link or Blink.

Each browser gets a random anonymous id. It is not tied to any person and is only used to keep your work private. Wallets are connected in the browser; the server never sees a private key. Details are in the in app Privacy page.

## Security

- No private keys in the repository or on the server; every transaction is signed in the user's wallet.
- API keys stay on the engine, never reach the browser, and are scrubbed from every response and stream.
- Rate limits per visitor on every route, request bodies capped at 256 KB, inputs validated, security headers on every response.
- Personal risk limits are clamped to a safety floor on the server, so nobody can switch the safety gate off.
- Personal patrols are capped per server and pause after two hours without a visit.
- Hash chained audit log of signals, missions, settings changes and built transactions (`/api/audit/verify`).
- `npm audit` reports zero vulnerabilities; transitive packages with advisories are pinned to patched versions through `overrides`.

To report a vulnerability, see **[SECURITY.md](SECURITY.md)**. Please do not open a public issue.

## Languages and accessibility

34 languages: English, Russian, German, Polish, Spanish, Vietnamese, French, Brazilian Portuguese, Arabic, Bulgarian, Czech, Danish, Greek, Finnish, Hebrew, Hindi, Croatian, Hungarian, Indonesian, Italian, Japanese, Korean, Lithuanian, Dutch, Norwegian, Romanian, Slovak, Slovenian, Swedish, Thai, Turkish, Ukrainian, Simplified Chinese and Traditional Chinese.

Translations are cached per phrase and language, so switching is instant after the first use. Token names, tickers and the Provenance brand are never translated, and the layout stays left to right so charts and numbers read the same everywhere. Light and dark themes follow your system by default.

## Troubleshooting

| Problem | Fix |
|---|---|
| `node:sqlite` not found | Upgrade to Node 22.13 or newer. |
| Port 5173 or 8787 already in use | Stop the other process, or set `SERVER_PORT` to another port. |
| Holder data is slow or missing | The public Solana RPC is rate limited. Set a private `SOLANA_RPC_URL`. |
| Some data shows as not available | Your CoinGecko plan does not include that endpoint. The gap is labelled; add a Pro or Analyst key. |
| Memos look plain | Add `OPENROUTER_API_KEY`. Without it memos are assembled from evidence. |
| "Too many requests" | You hit a rate limit. Wait a minute. |

More for hosted setups in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#troubleshooting).

## FAQ

**Does Provenance trade for me?**
No. It builds a transaction and your wallet shows it to you. Nothing moves until you sign.

**Why was a token I like rejected?**
Open the Risk tab. The safety gate lists each check and whether it was proven. Unknown counts as not proven, on purpose.

**Can an Actionable token still go to zero?**
Yes. The safety gate removes the most common traps, but no research can remove market risk. Size your trades accordingly.

**Does it need a paid CoinGecko key?**
No. It runs keyless with fewer sources. The Analyst or Pro plan unlocks holders, megafilter, top traders, insights, news and the real time WebSocket.

**Which language model does it use?**
Any model on OpenRouter, set with `OPENROUTER_MODEL`. The analysis, the safety gate and the verdict do not depend on the model; it only writes the memo, plans missions and helps with translation.

## Roadmap

- Wallet alerts when a watched token's safety gate changes.
- More chains from the CoinGecko onchain API.
- Hosted database option for multi instance deployments.
- Public verdict pages with shareable images.

## Contributing

Contributions are welcome. Read **[CONTRIBUTING.md](CONTRIBUTING.md)** for setup, ground rules and the pull request checklist, and follow the **[Code of Conduct](CODE_OF_CONDUCT.md)**.

## License and attribution

Released under the **[MIT License](LICENSE)**.

Market and onchain data by [CoinGecko](https://www.coingecko.com/en/api). Swaps routed by [Jupiter](https://jup.ag). Multisig by [Squads](https://squads.so). Wallet and token icons belong to their respective owners.

**Disclaimer:** Provenance is research software, not financial advice. Crypto assets are highly risky. Verdicts can be wrong, data sources can be delayed or incomplete, and you are responsible for your own trades.
