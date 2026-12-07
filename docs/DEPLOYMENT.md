# Deploying Provenance

Provenance has two parts:

- **The website**: the pages people see. It is a static build (`dist/`) and runs anywhere, including Vercel.
- **The engine**: one Node.js server that does the research. It stays running to keep live streams open to every visitor, hold the CoinGecko WebSocket, run autonomous patrol and scoring on timers, and finish research runs that take about a minute. It stores verdicts, the track record and the audit log in a SQLite file on disk.

Vercel runs short lived functions with no lasting disk, so it hosts the website but cannot run the engine. The engine goes on Railway.

## Recommended setup: Vercel + Railway

| Part | Host | Address example |
|---|---|---|
| Website | Vercel | `https://provenance.vercel.app` (the address you share) |
| Engine | Railway | `https://provenance-production.up.railway.app` |

Deploy the engine first, because the website needs its address.

### Step 1: the engine on Railway

1. Push the repository to GitHub.
2. In Railway choose **New Project**, then **Deploy from GitHub repo**, and pick the repository. Railway reads `railway.json` and builds the `Dockerfile`.
3. Open the service, go to **Settings**, then **Networking**, and click **Generate Domain**. Railway passes this domain to the server automatically, so Blink links use it.
4. Right click the service canvas, choose **Add Volume** (or use the command palette) and mount it at `/data`. This keeps verdicts and the track record across redeploys.
5. Open **Variables** and add:

   | Variable | Value |
   |---|---|
   | `COINGECKO_PRO_API_KEY` | your CoinGecko key |
   | `OPENROUTER_API_KEY` | your OpenRouter key |
   | `OPENROUTER_MODEL` | optional, any OpenRouter model slug |
   | `SOLANA_RPC_URL` | a private RPC such as Helius (strongly recommended) |
   | `JUPITER_API_KEY` | optional |
   | `ADMIN_TOKEN` | `${{secret(48)}}` (Railway fills in a random key) |
   | `DATA_DIR` | `/data` |

6. Railway redeploys. Open `https://<railway domain>/api/health`; it should return `"ok": true`.
7. Copy the value of `ADMIN_TOKEN` from **Variables**. This is your operator key.

The Railway address also serves the full app on its own, which is handy for checking that the engine works.

### Step 2: the website on Vercel

1. In Vercel choose **Add New**, then **Project**, and import the same repository. `vercel.json` sets the build (`npm run build`, output `dist`).
2. Before the first deploy, open **Environment Variables** and add:

   | Variable | Value |
   |---|---|
   | `VITE_API_BASE` | your Railway address, for example `https://provenance-production.up.railway.app` (no trailing slash) |
   | `VITE_SOCIAL_X`, `VITE_SOCIAL_INSTAGRAM`, `VITE_SOCIAL_TELEGRAM` | optional footer links |

3. Deploy. Every request and live stream from the website now goes to the engine on Railway, which already accepts requests from other addresses.
4. Optional: add your own domain in Vercel under **Settings**, then **Domains**.

Never put API keys in Vercel. Vercel only builds the public website; all secrets stay on Railway. `VITE_` variables are public and baked into the website at build time.

If you change `VITE_API_BASE` later, redeploy on Vercel so the build picks it up.

### Step 3: check it

- Open your Vercel address. Agent HQ should show the agents and live market data.
- Research a token and wait for the verdict.
- Open **Settings**, enter the operator key, and confirm the risk policy unlocks.
- Open the site in a private window and confirm it does not see your missions.

## Other ways to host the engine

The engine is a standard Docker image, so any host that keeps a container running with a disk works.

| Host | How |
|---|---|
| Render | `render.yaml` blueprint included: **New**, then **Blueprint**. Starter plan for a disk. |
| Fly.io | `fly launch` detects the `Dockerfile`; add a volume at `/data`. |
| Any server with Docker | see below |

```bash
docker build -t provenance .
docker run -d --name provenance -p 8787:8787 --env-file .env -v provenance-data:/data provenance
```

## Environment variables

| Variable | Required | Where | Purpose |
|---|---|---|---|
| `COINGECKO_PRO_API_KEY` | Recommended | Engine | Analyst or Pro key. Unlocks holders, megafilter, top traders, insights, news and the WebSocket. |
| `COINGECKO_DEMO_API_KEY` | No | Engine | Free Demo key, if you have no Pro key. |
| `COINGECKO_PLAN` | No | Engine | Force a plan; detected automatically when blank. |
| `OPENROUTER_API_KEY` | Recommended | Engine | AI memos and mission planning. Without it memos are assembled from evidence. |
| `OPENROUTER_MODEL` | No | Engine | Any OpenRouter model slug. Blank uses `openrouter/auto`. |
| `OPENROUTER_TRANSLATE_MODEL` | No | Engine | Faster model used only for interface translation. |
| `SOLANA_RPC_URL` | Recommended | Engine | Private RPC for onchain holder scans and transaction status. |
| `JUPITER_API_KEY` | No | Engine | Higher Jupiter rate limits. |
| `PUBLIC_BASE_URL` | No on Railway | Engine | Public address of the engine for Blink links. Filled from Railway's domain automatically. |
| `ADMIN_TOKEN` | Yes when hosted | Engine | Operator key for the shared risk policy and patrol. |
| `DATA_DIR` | Yes when hosted | Engine | Folder for the database. Point it at the volume. |
| `TRUST_PROXY` | No | Engine | `1` (default) behind a hosting proxy, `0` when exposed directly. |
| `PORT` / `SERVER_PORT` | No | Engine | Listening port. Railway sets `PORT`; leave `SERVER_PORT` unset. |
| `RISK_*` | No | Engine | Starting values for the risk policy. |
| `WATCH_INTERVAL_SEC` | No | Engine | Patrol interval in seconds (60 to 3600). |
| `I18N_FAST` | No | Engine | `0` turns off the fast translation path and uses only the language model. |
| `VITE_API_BASE` | Yes on Vercel | Website build | Address of the engine. |
| `VITE_SOCIAL_*` | No | Website build | Footer links to X, Instagram and Telegram. |

## Troubleshooting

| Symptom | Fix |
|---|---|
| Vercel site says it could not reach its server | `VITE_API_BASE` is missing or wrong. Fix it in Vercel and redeploy. |
| Railway deploy fails its health check | Open the deploy logs. Usually a missing variable or a slow RPC; a private `SOLANA_RPC_URL` helps. |
| Verdicts disappear after each deploy | The volume is not mounted at `/data`, or `DATA_DIR` is not `/data`. |
| Everyone shares one rate limit | Keep `TRUST_PROXY=1`. |
| Holder data is slow or missing | The public Solana RPC is rate limited. Set a private `SOLANA_RPC_URL`. |
| Blink links point at localhost | Generate a Railway domain, or set `PUBLIC_BASE_URL`. |
| Settings say only the operator can change them | Enter `ADMIN_TOKEN` in Settings. |
