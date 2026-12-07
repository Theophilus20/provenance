# Contributing to Provenance

Thanks for helping. Provenance deals with real money decisions, so the bar is simple: every number must be traceable to its source, and the safety gate must never get weaker.

## Ground rules

1. **Grounded data only.** Agents produce evidence objects with a source request, a JSON path and a method. Never invent, estimate or hard code a market figure. If a source does not answer, record a gap.
2. **Fail closed.** A check that cannot be proven counts as not proven. Changes that let an unknown pass a safety check will not be merged.
3. **Plain language in the interface.** No developer words, codes or raw errors on screen. No long dashes in interface copy. Token names and the Provenance brand are never translated.
4. **Fits everywhere.** Text must fit in every supported language and on phone, tablet and desktop. The layout never mirrors for right to left scripts.
5. **No secrets in code.** Keys come from environment variables only.

## Getting set up

```bash
git clone <your fork>
cd provenance
npm install
cp .env.example .env      # Windows: copy .env.example .env
npm run dev
```

The web app runs on http://localhost:5173 and the API on http://localhost:8787. Everything works without keys, with fewer data sources.

## Before you open a pull request

Run all of these and make sure they pass:

```bash
npm run typecheck
npm test
npm run build
npm audit
```

Then open the app and check the pages you touched in light and dark mode, in at least one long language (German or Russian) and one right to left language (Arabic), and at phone width.

## Project layout

| Folder | What lives there |
|---|---|
| `server/agents/` | The eight agents, the orchestrator, missions and Launch Radar |
| `server/coingecko/` | Tiered CoinGecko client, endpoint map, WebSocket hub |
| `server/solana/` | Mint decoder, holders, Jupiter quotes and swaps, Blinks, Squads |
| `server/ta/` | Indicators, chart reader, strategy desk |
| `server/reasoning/` | OpenRouter client, memo writer, deep dive, grounding verifier |
| `server/store/` | SQLite tables and the audit log |
| `web/src/components/` | Pages and UI |
| `web/src/lib/` | State, formatting, translation, time filters |
| `web/src/pixel/` | The Situation Room canvas |
| `tests/` | Unit tests (Node test runner) |

## Writing tests

Tests use the built in Node test runner through `tsx`. Put new files in `tests/` with the `.test.ts` suffix. Any change to the safety gate, holder analysis, strategy desk or grounding verifier needs a test.

## Commit messages

Use the imperative mood and say what changed and why, for example `Block tokens whose sell test loses more than 25%`. Keep unrelated changes in separate commits.

## Reporting bugs and ideas

Use the issue templates. For anything security related, follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

## Code of conduct

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).
