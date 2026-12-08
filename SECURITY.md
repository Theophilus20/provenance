# Security policy

Provenance builds real Solana transactions and handles API keys, so security reports are taken seriously and handled before anything else.

## Supported versions

| Version | Supported |
|---|---|
| `main` branch | Yes |
| Older commits and forks | No |

## Reporting a vulnerability

Please **do not open a public issue** for a security problem.

Use GitHub's private reporting instead: open the repository's **Security** tab and choose **Report a vulnerability**. Include:

- what the problem is and where it lives (file, route or page)
- steps to reproduce it, or a proof of concept
- what an attacker could do with it
- any fix you would suggest

You will get an acknowledgement within 72 hours and a status update at least once a week until it is resolved. Once a fix ships, you will be credited in the changelog unless you prefer to stay anonymous.

## Scope

In scope:

- the API server in `server/` and the web app in `web/`
- anything that could move a user's funds without their approval, bypass the safety gate or the safety floor on risk limits, or mark an unsafe token as Actionable
- leaks of API keys, the RPC URL or the operator key
- ways to read or change another visitor's research, verdicts, missions, patrol or risk limits

Out of scope:

- bugs in third party services (CoinGecko, Jupiter, Solana RPC providers, wallets); please report those to the provider
- rate limit exhaustion of a deployment you do not run
- research verdicts you disagree with; those are not security issues, open a normal issue

## How Provenance protects users

- **No private keys.** The server never holds or asks for a wallet key. Every transaction is built unsigned and signed in the user's own wallet.
- **Keys stay on the server.** CoinGecko, OpenRouter, Jupiter and RPC credentials are read from environment variables, never sent to the browser, and scrubbed from every API response and event stream.
- **Fail closed research.** A token is only Actionable when all six safety checks are proven. Unknown counts as not proven.
- **Policy enforced in code.** Position caps, the price gap check against CoinGecko and the approval threshold run on the server before any transaction is built.
- **Confirmed only onchain.** A purchase is marked as bought only after the Solana network confirms the signature.
- **Personal settings with a safety floor.** Each visitor's risk limits apply only to them and are clamped on the server, so the safety gate can never be switched off.
- **Private by default.** Each browser gets an anonymous id; research, verdicts, the track record, Launch Radar and Scout results, missions, patrol rounds and all their live activity are only listed for and sent to that browser. Patrols are capped per server and pause after two hours without a visit.
- **Abuse limits.** Every API route is rate limited per visitor, request bodies are capped at 256 KB, and inputs are validated.
- **Tamper evident audit log.** Signals, missions, settings changes and built transactions are written to a hash chained log that can be verified at `/api/audit/verify`.
- **Dependencies.** `npm audit` reports zero known vulnerabilities; transitive packages with advisories are pinned to patched versions through `overrides` in `package.json`.

## For operators

- Never commit `.env`. It is in `.gitignore`.
- Set a long random `ADMIN_TOKEN` if you use the server wide patrol API.
- Use a private RPC endpoint and keep its URL secret.
- Keep `TRUST_PROXY=1` only when the server sits behind a proxy you trust.
