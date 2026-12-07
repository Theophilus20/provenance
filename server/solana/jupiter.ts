import { config, USDC_MINT } from "../config.ts";
import { registerSource, type SourceRef } from "../lineage.ts";
import { agentContext, bus } from "../bus.ts";

/**
 * Jupiter executable-price layer.
 * Swap API V2 (api.jup.ag/swap/v2/order), keyless works at ~0.5 rps; with JUPITER_API_KEY higher.
 * Falls back to the legacy lite-api v1 quote if V2 is unreachable.
 */

const V2 = "https://api.jup.ag/swap/v2";
const V1_LITE = "https://lite-api.jup.ag/swap/v1";
const rps = config.solana.jupiterKey ? 1 : 0.5;
let next = 0;
async function slot() {
  const gap = 1000 / rps + 50;
  const now = Date.now();
  const s = Math.max(now, next);
  next = s + gap;
  if (s > now) await new Promise((r) => setTimeout(r, s - now));
}

export interface Quote {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  priceImpactPct: number | null;
  routeLabels: string[];
  router: string;
  transaction: string | null;
  requestId: string | null;
  source: SourceRef;
}

async function getJson(url: string, endpoint: string, params: Record<string, unknown>) {
  const ctx = agentContext.getStore();
  await slot();
  const t0 = performance.now();
  const headers: Record<string, string> = { accept: "application/json" };
  if (config.solana.jupiterKey) headers["x-api-key"] = config.solana.jupiterKey;
  let status = 0;
  let body: any = null;
  let err: string | undefined;
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
    status = res.status;
    body = await res.json().catch(() => null);
    if (!res.ok) err = body?.error || body?.errorMessage || `HTTP ${status}`;
  } catch (e: any) {
    err = e?.message ?? String(e);
  }
  const latencyMs = Math.round(performance.now() - t0);
  const source = registerSource({ provider: "jupiter", endpoint, url: url.replace(/taker=[^&]+/, "taker=…"), params, fetchedAt: Date.now(), latencyMs, status, plan: config.solana.jupiterKey ? "key" : "keyless", cache: false }, body);
  bus.emitEvent({ agent: ctx?.agent ?? "system", runId: ctx?.runId ?? null, type: "call", text: `GET ${endpoint} ${params.amount ?? ""}`, provider: "jupiter", endpoint, latencyMs, data: { sourceId: source.id, status, error: err } });
  return { body, source, err };
}

function parse(body: any, source: SourceRef, inputMint: string, outputMint: string): Quote | null {
  if (!body || !body.outAmount) return null;
  const rp: any[] = body.routePlan ?? [];
  // v1 reports priceImpactPct as a fraction ("0.0012" = 0.12%); v2 reports priceImpact in percent.
  const pi = body.priceImpactPct !== undefined && body.priceImpactPct !== null ? Number(body.priceImpactPct) * 100 : body.priceImpact !== undefined && body.priceImpact !== null ? Number(body.priceImpact) : null;
  return {
    inputMint,
    outputMint,
    inAmount: String(body.inAmount),
    outAmount: String(body.outAmount),
    priceImpactPct: pi === null || Number.isNaN(pi) ? null : Math.abs(pi),
    routeLabels: rp.map((r) => r?.swapInfo?.label).filter(Boolean),
    router: body.router ?? "metis-v1",
    transaction: body.transaction || null,
    requestId: body.requestId ?? null,
    source,
  };
}

export async function quote(inputMint: string, outputMint: string, amountRaw: string, slippageBps = 100, taker?: string): Promise<{ quote: Quote | null; error?: string; source?: SourceRef }> {
  const params: Record<string, unknown> = { inputMint, outputMint, amount: amountRaw, slippageBps };
  const qs = new URLSearchParams({ inputMint, outputMint, amount: amountRaw, slippageBps: String(slippageBps) });
  if (taker) qs.set("taker", taker);
  const v2 = await getJson(`${V2}/order?${qs}`, "/swap/v2/order", params);
  const q2 = parse(v2.body, v2.source, inputMint, outputMint);
  if (q2) return { quote: q2 };
  if (taker) return { quote: null, error: v2.err ?? "no route", source: v2.source };
  const v1 = await getJson(`${V1_LITE}/quote?${new URLSearchParams({ inputMint, outputMint, amount: amountRaw, slippageBps: String(slippageBps), restrictIntermediateTokens: "true" })}`, "/swap/v1/quote", params);
  const q1 = parse(v1.body, v1.source, inputMint, outputMint);
  if (q1) return { quote: q1 };
  return { quote: null, error: v2.err ?? v1.err ?? "no route", source: v1.source };
}

/**
 * Depth probe: quote USDC→token at increasing notional sizes to measure the real
 * executable price curve. The effective price at each size vs CoinGecko's reference
 * price gives true slippage, not a model.
 */
export async function depthProbe(mint: string, decimals: number, refPriceUsd: number | null, sizesUsd = [50, 250, 1000, 5000]) {
  const points: { sizeUsd: number; outTokens: number | null; effPriceUsd: number | null; gapBps: number | null; impactPct: number | null; route: string[]; sourceId: string | null; error?: string }[] = [];
  for (const sizeUsd of sizesUsd) {
    const raw = String(Math.round(sizeUsd * 1e6)); // USDC has 6 decimals
    const r = await quote(USDC_MINT, mint, raw, 100);
    if (!r.quote) {
      points.push({ sizeUsd, outTokens: null, effPriceUsd: null, gapBps: null, impactPct: null, route: [], sourceId: r.source?.id ?? null, error: r.error });
      continue;
    }
    const outTokens = Number(r.quote.outAmount) / 10 ** decimals;
    const eff = outTokens > 0 ? sizeUsd / outTokens : null;
    const gap = eff && refPriceUsd ? ((eff - refPriceUsd) / refPriceUsd) * 10_000 : null;
    points.push({ sizeUsd, outTokens, effPriceUsd: eff, gapBps: gap, impactPct: r.quote.priceImpactPct, route: r.quote.routeLabels, sourceId: r.quote.source.id });
  }
  return points;
}

/** Build an unsigned swap transaction for a wallet (V2 /order with taker). */
export async function buildSwap(inputMint: string, outputMint: string, amountRaw: string, taker: string, slippageBps = 100) {
  return quote(inputMint, outputMint, amountRaw, slippageBps, taker);
}

/** Raw swap instructions for composing into a Squads vault transaction (legacy v1 swap-instructions). */
export async function swapInstructions(inputMint: string, outputMint: string, amountRaw: string, userPublicKey: string, slippageBps = 100) {
  const qv1 = await getJson(`${V1_LITE}/quote?${new URLSearchParams({ inputMint, outputMint, amount: amountRaw, slippageBps: String(slippageBps), restrictIntermediateTokens: "true", maxAccounts: "40" })}`, "/swap/v1/quote", { inputMint, outputMint, amount: amountRaw });
  if (!qv1.body?.outAmount) return { error: qv1.err ?? "no route", quote: null, ix: null, source: qv1.source };
  const ctx = agentContext.getStore();
  await slot();
  const t0 = performance.now();
  const res = await fetch(`${V1_LITE}/swap-instructions`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(config.solana.jupiterKey ? { "x-api-key": config.solana.jupiterKey } : {}) },
    body: JSON.stringify({ quoteResponse: qv1.body, userPublicKey, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true }),
    signal: AbortSignal.timeout(15_000),
  }).catch((e) => ({ ok: false, status: 0, json: async () => ({ error: String(e) }) }) as any);
  const body = await res.json().catch(() => null);
  const source = registerSource({ provider: "jupiter", endpoint: "/swap/v1/swap-instructions", url: `${V1_LITE}/swap-instructions`, params: { userPublicKey, amount: amountRaw }, fetchedAt: Date.now(), latencyMs: Math.round(performance.now() - t0), status: res.status, plan: "keyless", cache: false }, body);
  bus.emitEvent({ agent: ctx?.agent ?? "executor", runId: ctx?.runId ?? null, type: "call", text: "POST /swap/v1/swap-instructions", provider: "jupiter", endpoint: "/swap/v1/swap-instructions", data: { sourceId: source.id } });
  if (!res.ok || !body?.swapInstruction) return { error: body?.error ?? `HTTP ${res.status}`, quote: qv1.body, ix: null, source };
  return { quote: qv1.body, ix: body, source };
}

/**
 * Directly-sendable swap transaction for a wallet (Blink / in-app signing).
 * Primary: legacy v1 quote + /swap (returns a fully formed v0 tx the wallet sends itself).
 * Fallback: Swap V2 /order with taker.
 */
export async function buildSwapTx(inputMint: string, outputMint: string, amountRaw: string, userPublicKey: string, slippageBps = 100): Promise<{ tx: string | null; quote: any; error?: string; sourceId?: string; via?: string }> {
  const qv1 = await getJson(`${V1_LITE}/quote?${new URLSearchParams({ inputMint, outputMint, amount: amountRaw, slippageBps: String(slippageBps), restrictIntermediateTokens: "true" })}`, "/swap/v1/quote", { inputMint, outputMint, amount: amountRaw });
  if (qv1.body?.outAmount) {
    await slot();
    const t0 = performance.now();
    const res = await fetch(`${V1_LITE}/swap`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(config.solana.jupiterKey ? { "x-api-key": config.solana.jupiterKey } : {}) },
      body: JSON.stringify({ quoteResponse: qv1.body, userPublicKey, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true, dynamicSlippage: false, prioritizationFeeLamports: { priorityLevelWithMaxLamports: { maxLamports: 2_000_000, priorityLevel: "high" } } }),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    const body: any = res ? await res.json().catch(() => null) : null;
    const source = registerSource({ provider: "jupiter", endpoint: "/swap/v1/swap", url: `${V1_LITE}/swap`, params: { amount: amountRaw, outputMint }, fetchedAt: Date.now(), latencyMs: Math.round(performance.now() - t0), status: res?.status ?? 0, plan: "keyless", cache: false }, body ? { ...body, swapTransaction: body.swapTransaction ? `<${body.swapTransaction.length} bytes base64>` : undefined } : null);
    if (body?.swapTransaction) return { tx: body.swapTransaction, quote: qv1.body, sourceId: source.id, via: "jupiter v1 /swap" };
  }
  const v2 = await quote(inputMint, outputMint, amountRaw, slippageBps, userPublicKey);
  if (v2.quote?.transaction) return { tx: v2.quote.transaction, quote: v2.quote, sourceId: v2.quote.source.id, via: "jupiter v2 /order" };
  return { tx: null, quote: null, error: v2.error ?? qv1.err ?? "no route" };
}
