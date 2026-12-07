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
