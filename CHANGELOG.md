# Changelog

All notable changes to Provenance are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org).

## [0.1.0] 2026-12-07

First public release, built for the CoinGecko × Superteam **Long Tail: AI Agents** hackathon.

### Research

- Eight agents (Scout, Chartist, Sentinel, Flow, Narrative, Executor, Arbiter, Auditor) that research Solana tokens with 40+ CoinGecko endpoints, Solana RPC and Jupiter.
- Evidence lineage: every figure links to the exact request, JSON path and method it came from.
- Grounding verifier that checks every number in the memo against the cited evidence.
- Full analysis with seven sections built straight from the agents' measurements, so depth does not depend on the language model.
- Strategy desk with twelve strategies, triple barrier backtests on each token's own history, regime detection and forming candle exclusion.
- Missions in plain language, planned by the language model or by deterministic rules.
- Launch Radar for fresh launches, graded A to F with scam patterns flagged.
- Track record that scores every verdict at 1h, 4h, 24h and 7d and updates learned weights.

### Safety

- Fail closed safety gate with six checks (mint powers, holder spread, sell test, real sellers, minimum age, liquidity). Unknown counts as not proven.
- Onchain holder analysis that separates wallets from program accounts and detects lookalike wallet clusters, with a full token account scan when CoinGecko has no holder data.
- Sell test (buy quote, then sell the same tokens back) used as the honeypot answer when CoinGecko has not analysed a token. Launch Radar runs it on every launch.
- Purchases are marked bought only after onchain confirmation.

### Trading

- Pay with SOL, USDC or USDT through Jupiter, rechecked against CoinGecko's price before signing.
- Solana Actions (Blinks) and Squads multisig proposals.
- Phantom, Solflare, Backpack, OKX, Coinbase, Trust and any Wallet Standard wallet, including mobile in-app browsers.

### Interface

- Agent HQ with the live Situation Room, light and dark themes.
- 34 languages with instant switching, including canvas text; layout never mirrors.
- Docs with one page per section, a guided tour, legal pages and a full footer.
- Personal time filters on every board, stored in the browser.

### Security and deployment

- Every visitor's research is private: verdicts, track record, Launch Radar, Scout, missions and live agent activity are shown only to the browser that started them.
- Personal risk limits and a personal autonomous patrol for every visitor, with a server side safety floor and a cap on active patrols.
- Per visitor rate limits, request size caps, input validation, security headers and secret scrubbing in every response.
- Patched transitive dependencies through `overrides`; `npm audit` reports zero vulnerabilities.
- Ready for Vercel (website) plus Railway (engine): `vercel.json`, `railway.json`, a Docker image, a Render blueprint, `VITE_API_BASE` for split hosting, and support for `PORT`, `DATA_DIR` and Railway's public domain.
