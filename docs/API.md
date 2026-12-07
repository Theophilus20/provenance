# API reference

The engine exposes a JSON API under `/api`. The web app uses it, and so can scripts and other tools. All responses are JSON unless marked as a stream.

- **Base address:** `http://localhost:8787` locally, or your engine's public address.
- **Browser id:** send `x-pv-client: <16 to 64 letters and digits>` to keep missions private to that id. The web app creates one per browser.
- **Operator key:** send `x-admin-token: <ADMIN_TOKEN>` to change shared settings.
- **Rate limits** (per visitor, per minute):

  | Group | Limit |
  |---|---|
  | Radar and scout runs | 3 |
  | Scoring | 4 |
  | Missions | 6 |
  | Chat | 8 |
  | Research | 12 |
  | Trades | 30 |
  | Lookups | 40 |
  | Translation | 150 |
  | Everything else | 600 |

  Over the limit you get `429` with a `retry-after` header.
- **Errors** look like `{ "error": "plain language message" }` with a 4xx or 5xx status.

## Status

| Method | Path | Returns |
|---|---|---|
| GET | `/api/health` | CoinGecko plan and usage, live stream state, language model state, Solana slot, patrol state and the risk policy |
| GET | `/api/market` | Global market, prices, trending coins and pools, categories and insights for Agent HQ |

## Research

| Method | Path | Body or query | Returns |
|---|---|---|---|
| POST | `/api/analyze` | `{ "query": "BONK" }` (symbol, name, mint or pool, up to 200 characters) | `{ ok, runId }`. The research runs in the background; follow it on `/api/events` |
| GET | `/api/resolve` | `?q=BONK` | The pool the query resolves to, decimals and alternatives |
| GET | `/api/signals` | | The latest 60 verdicts |
| GET | `/api/signals/:id` | | One verdict with its full payload: target, fusion (verdict, score, confidence, reasons), memo, deep dive, flags, gaps, evidence, sources, agent reports, trade plan and policy |
| GET | `/api/evidence/:id` | | One evidence object: value, unit, source, JSON path and method |
| GET | `/api/sources/:id` | `?path=` optional | The recorded source request: endpoint, time, latency and the raw response (or the value at `path`) |
| GET | `/api/backtest/:pool` | | Backtest of the active chart conditions on that pool |

## Live streams (Server Sent Events)

| Path | Query | Events |
|---|---|---|
| `/api/events` | `since`, `boot`, `client` | `hello` with the server boot id, then `agent` events (status, call, thought, handoff, verdict, signal) and `tick`. Missions from other browsers are not sent |
| `/api/live/:pool` | `mint`, `tf` (`1m`, `5m`, `15m`, `1h`, `4h`, `1d`) | Candles, trades and pool stats for the live chart |

## Missions

| Method | Path | Body | Returns |
|---|---|---|---|
| POST | `/api/missions` | `{ "text": "Find new launches from the last 24h" }` (up to 500 characters) | The new mission. It is planned and run in the background |
| GET | `/api/missions` | | This browser's missions (by `x-pv-client`), newest first |

## Discovery

| Method | Path | Body or query | Returns |
|---|---|---|---|
| POST | `/api/launches/run` | `{ runId?, maxAgeHours? (1 to 168), minLiquidityUsd? }` | Launch Radar results: launches with grade, score, checks and red flags |
| GET | `/api/launches` | | The latest Launch Radar results |
| POST | `/api/scout/run` | `{ runId?, rules?: { minLiquidityUsd, minVolume24hUsd, maxAgeHours }, deepDive? }` | Scout screening results |
| GET | `/api/scout/latest` | | The latest Scout results |
| GET | `/api/scan` | `?minLiq=&minVol=&maxAge=` | One quick patrol sweep |

## Track record

| Method | Path | Returns |
|---|---|---|
| GET | `/api/performance` | Hit rates, calibration and learned weights |
| POST | `/api/evaluate` | Scores every verdict whose horizon has passed |
| GET | `/api/audit/verify` | Verifies the hash chained audit log |

## Settings (shared)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/settings` | Risk policy, patrol, data source state, and `canEdit` for the caller |
| POST | `/api/settings` | Operator only. `{ risk?: { maxPositionUsd, humanApprovalUsd, maxPriceGapBps, minLiquidityUsd, maxTop10Pct, maxPriceImpactBps, minAgeHours }, watch?: { intervalSec } }`. Each value is range checked |
| POST | `/api/watch` | Operator only. `{ on: boolean, rules?: { minLiquidityUsd, minVolume24hUsd, maxAgeHours } }` turns autonomous patrol on or off |

## Trading

Nothing is ever signed on the server. Each route returns an unsigned transaction for the user's wallet to review and sign.

| Method | Path | Body or query | Returns |
|---|---|---|---|
| POST | `/api/swap/build` | `{ mint, amountUsd, account, pay?: "USDC" \| "SOL" \| "USDT", signalId? }` | `{ transaction (base64), via, gapBps, refPrice, outAmount, pay, payAmount, requiresApproval }`. Refused with `422` when the risk policy or the CoinGecko price check fails |
| GET | `/api/tx/:signature` | | `{ status: "pending" \| "confirmed" \| "finalized" \| "failed" \| "unknown" }`. The web app marks a purchase bought only after confirmation |
| POST | `/api/squads/propose` | `{ multisig, member, mint, amountUsd, direction?, signalId? }` | A Squads vault transaction and proposal for the member to sign |
| GET | `/api/treasury/:address` | `?maxSinglePct=&minStablePct=&monthlyBurnUsd=` | Holdings, exposure, runway and policy breaches |

## Solana Actions (Blinks)

| Method | Path | Notes |
|---|---|---|
| GET | `/actions.json` | Actions rules file |
| GET | `/api/actions/trade` | `?mint=&signal=`. The Action card with preset amounts |
| POST | `/api/actions/trade` | `?mint=&signal=&amount=` with body `{ "account": "<wallet>" }`. Returns a signable transaction, under the same policy gate as the app |

## Translation

| Method | Path | Notes |
|---|---|---|
| GET | `/api/i18n/languages` | Supported languages |
| GET | `/api/i18n/dict` | `?lang=fr`. Every known phrase for that language |
| POST | `/api/i18n/translate` | `{ lang, texts: string[] }` (up to 150 texts of up to 600 characters) |

## Other

| Method | Path | Notes |
|---|---|---|
| GET | `/api/llm/models` | Available OpenRouter models and the current one |
| POST | `/api/chat` | Streamed analyst chat. `{ messages: [{ role, content }] }`, last 20 messages, 4000 characters each |

## Example

```bash
# start research
curl -X POST http://localhost:8787/api/analyze -H "content-type: application/json" -d '{"query":"BONK"}'

# a minute later, read the newest verdict
curl http://localhost:8787/api/signals
```
