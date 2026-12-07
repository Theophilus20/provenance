import { AsyncLocalStorage } from "node:async_hooks";
import { parse } from "dotenv";
import { existsSync, readFileSync } from "node:fs";

// Values written in .env win over machine-wide environment variables (blank lines are ignored),
// so a stale system variable can never shadow the key you put in this project.
if (existsSync(".env")) {
  for (const [k, v] of Object.entries(parse(readFileSync(".env")))) if (v.trim() !== "") process.env[k] = v.trim();
}

const num = (v: string | undefined, d: number) => (v && !Number.isNaN(Number(v)) ? Number(v) : d);

export type Plan = "public" | "demo" | "basic" | "analyst" | "lite" | "pro" | "enterprise";
export const PLAN_RANK: Record<Plan, number> = { public: 0, demo: 1, basic: 2, analyst: 3, lite: 3, pro: 3, enterprise: 4 };

const proKey = process.env.COINGECKO_PRO_API_KEY?.trim() || "";
const demoKey = process.env.COINGECKO_DEMO_API_KEY?.trim() || "";
const declared = (process.env.COINGECKO_PLAN?.trim().toLowerCase() || "") as Plan | "";

export const config = {
  port: num(process.env.SERVER_PORT || process.env.PORT, 8787),
  // on Railway the public domain is provided automatically, so Blink links work without extra setup
  publicBaseUrl: process.env.PUBLIC_BASE_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : "") || `http://localhost:${num(process.env.SERVER_PORT || process.env.PORT, 8787)}`,
  coingecko: {
    proKey,
    demoKey,
    plan: (declared || (proKey ? "analyst" : demoKey ? "demo" : "public")) as Plan,
    mcp: (process.env.COINGECKO_MCP || "off").toLowerCase() === "on",
  },
  llm: {
    provider: "openrouter" as const,
    apiKey: process.env.OPENROUTER_API_KEY?.trim() || "",
    /** default model slug (any model on openrouter.ai/models); switchable at runtime from the UI */
    model: process.env.OPENROUTER_MODEL?.trim() || "openrouter/auto",
  },
  solana: {
    rpcUrl: process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com",
    jupiterKey: process.env.JUPITER_API_KEY || "",
  },
  risk: {
    maxPositionUsd: num(process.env.RISK_MAX_POSITION_USD, 500),
    humanApprovalUsd: num(process.env.RISK_HUMAN_APPROVAL_USD, 50),
    maxPriceGapBps: num(process.env.RISK_MAX_PRICE_GAP_BPS, 150),
    minLiquidityUsd: num(process.env.RISK_MIN_LIQUIDITY_USD, 25_000),
    maxTop10Pct: num(process.env.RISK_MAX_TOP10_PCT, 60),
    maxPriceImpactBps: num(process.env.RISK_MAX_PRICE_IMPACT_BPS, 300),
    // a token younger than this can never be Actionable, however clean it looks: too little history to trust
    minAgeHours: num(process.env.RISK_MIN_AGE_HOURS, 6),
  },
  watchIntervalSec: num(process.env.WATCH_INTERVAL_SEC, 300),
};

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const WSOL_MINT = "So11111111111111111111111111111111111111112";
export const USDT_MINT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
/** tokens a buyer can pay with; the amount is always chosen in USD */
export const PAY_TOKENS = { USDC: { mint: USDC_MINT, decimals: 6 }, USDT: { mint: USDT_MINT, decimals: 6 }, SOL: { mint: WSOL_MINT, decimals: 9 } } as const;
export const SOLANA_CAIP2 = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";


// ── personal risk limits ──────────────────────────────────────────────────
// Every visitor sets their own limits in Settings; the browser sends them with each request and they
// apply only to that visitor's research and trades. config.risk holds the defaults for visitors who
// changed nothing and for autonomous patrol. The bounds keep a safety floor nobody can go below.
export type Risk = typeof config.risk;
export const RISK_BOUNDS: Record<keyof Risk, [number, number]> = {
  maxPositionUsd: [1, 100_000],
  humanApprovalUsd: [0, 100_000],
  maxPriceGapBps: [10, 500],
  minLiquidityUsd: [5_000, 1e9],
  maxTop10Pct: [10, 80],
  maxPriceImpactBps: [10, 1_000],
  minAgeHours: [1, 168],
};
export const riskCtx = new AsyncLocalStorage<Risk>();
/** The limits that apply right now: the requesting visitor's own, or the defaults. */
export const risk = (): Risk => riskCtx.getStore() ?? config.risk;
/** Read a visitor's limits from the request header, clamped to the safety bounds. */
export function personalRisk(header: unknown): Risk {
  const out = { ...config.risk };
  if (typeof header !== "string" || !header || header.length > 2000) return out;
  let raw: any;
  try {
    raw = JSON.parse(header);
  } catch {
    return out;
  }
  if (!raw || typeof raw !== "object") return out;
  for (const k of Object.keys(RISK_BOUNDS) as (keyof Risk)[]) {
    const n = Number(raw[k]);
    if (raw[k] === undefined || raw[k] === null || raw[k] === "" || !Number.isFinite(n)) continue;
    const [lo, hi] = RISK_BOUNDS[k];
    out[k] = Math.min(hi, Math.max(lo, n));
  }
  return out;
}
