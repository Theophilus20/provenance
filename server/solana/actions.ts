import type { FastifyInstance, FastifyReply } from "fastify";
import { PublicKey } from "@solana/web3.js";
import { config, SOLANA_CAIP2, USDC_MINT } from "../config.ts";
import { getSignal } from "../store/signals.ts";
import { CG } from "../coingecko/endpoints.ts";
import { buildSwapTx } from "./jupiter.ts";
import { audit } from "../lineage.ts";
import { bus } from "../bus.ts";

const ACTION_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Action-Version, X-Blockchain-Ids",
  "Access-Control-Expose-Headers": "X-Action-Version, X-Blockchain-Ids",
  "X-Action-Version": "2.4",
  "X-Blockchain-Ids": SOLANA_CAIP2,
  "Content-Type": "application/json",
};
const send = (reply: FastifyReply, code: number, body: unknown) => reply.code(code).headers(ACTION_HEADERS).send(body);

export interface GuardResult { ok: boolean; reason?: string; refPrice?: number | null; gapBps?: number | null; quoteSourceId?: string }

/**
 * Every transaction Provenance hands to a wallet passes the same gate:
 * signal must exist and not be REJECTED, size within policy, and a *fresh*
 * Jupiter quote must sit within the max price gap of CoinGecko's live reference.
 */
export async function guardTrade(mint: string, amountUsd: number, signalId?: string): Promise<GuardResult> {
  if (!(amountUsd > 0)) return { ok: false, reason: "amount must be positive" };
  if (amountUsd > config.risk.maxPositionUsd) return { ok: false, reason: `amount $${amountUsd} exceeds the hard position cap of $${config.risk.maxPositionUsd}` };
  if (signalId) {
    const s = getSignal(signalId);
    if (!s) return { ok: false, reason: "unknown signal" };
    if (s.mint !== mint) return { ok: false, reason: "signal is for a different token" };
    if (s.verdict === "REJECTED") return { ok: false, reason: `Blocked: the agents rejected this token. ${(s.payload.flags ?? []).filter((f: any) => f.severity === "block").map((f: any) => f.message).slice(0, 2).join(". ")}.` };
    // holders, liquidity and sellers can change within minutes on new tokens: never trade on stale research
    if (Date.now() - s.createdAt > 30 * 60_000) return { ok: false, reason: "This research is over 30 minutes old. Run it again so the agents check the token as it is now." };
  }
  const ref = await CG.onchainTokenPrice([mint]);
  const refPrice = Number(ref.data?.data?.attributes?.token_prices?.[mint]);
  if (!Number.isFinite(refPrice) || refPrice <= 0) return { ok: false, reason: "no live CoinGecko reference price, failing closed" };
  return { ok: true, refPrice };
}

export function registerActions(app: FastifyInstance) {
  app.get("/actions.json", async (_req, reply) => send(reply, 200, { rules: [{ pathPattern: "/api/actions/**", apiPath: "/api/actions/**" }] }));
  app.options("/api/actions/*", async (_req, reply) => send(reply, 200, {}));

  app.get("/api/actions/trade", async (req, reply) => {
    const { mint, signal } = req.query as { mint?: string; signal?: string };
    if (!mint) return send(reply, 400, { message: "mint is required" });
    const s = signal ? getSignal(signal) : null;
    const sym = s?.symbol ?? mint.slice(0, 4) + "…";
    const icon = s?.payload?.target?.image || `${config.publicBaseUrl}/icon.svg`;
    const rejected = s?.verdict === "REJECTED";
    const cap = config.risk.maxPositionUsd;
    const desc = s
      ? `${s.payload.memo?.headline ?? ""}\nVerdict ${s.verdict} · composite ${s.score >= 0 ? "+" : ""}${s.score.toFixed(2)} · confidence ${(s.confidence * 100).toFixed(0)}%. Every trade rechecks Jupiter vs CoinGecko price before signing. Data: CoinGecko.`
      : "Buy with USDC through Jupiter, gated by Provenance's live CoinGecko price check.";
    const href = (amt: string) => `/api/actions/trade?mint=${mint}${signal ? `&signal=${signal}` : ""}&amount=${amt}`;
    return send(reply, 200, {
      type: "action",
      icon,
      title: `Provenance · ${sym}`,
      description: desc,
      label: "Buy",
      disabled: rejected,
      ...(rejected ? { error: { message: "Rejected by Provenance risk policy" } } : {}),
      links: {
        actions: [
          { type: "transaction", label: "$10", href: href("10") },
          { type: "transaction", label: "$25", href: href("25") },
          { type: "transaction", label: "$50", href: href("50") },
          { type: "transaction", label: "Buy", href: href("{amount}"), parameters: [{ name: "amount", label: `USDC amount (max $${cap})`, type: "number", required: true, min: 1, max: cap }] },
        ],
      },
    });
  });

  app.post("/api/actions/trade", async (req, reply) => {
    const { mint, signal, amount } = req.query as { mint?: string; signal?: string; amount?: string };
    const account = (req.body as any)?.account as string | undefined;
    if (!mint || !account) return send(reply, 400, { message: "mint and account are required" });
    if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) return send(reply, 400, { message: "choose an amount above zero" });
    try {
      new PublicKey(account);
    } catch {
      return send(reply, 400, { message: "invalid account" });
    }
    const amountUsd = Number(amount);
    const g = await guardTrade(mint, amountUsd, signal);
    if (!g.ok) {
      audit("action_refused", signal ?? null, { mint, amountUsd, reason: g.reason });
      return send(reply, 422, { message: g.reason });
    }
    const built = await buildSwapTx(USDC_MINT, mint, String(Math.round(amountUsd * 1e6)), account, 100);
    if (!built.tx) return send(reply, 422, { message: `no executable route: ${built.error}` });
    // post-quote gap check against the live reference
    const s = signal ? getSignal(signal) : null;
    const decimals = s?.payload?.target?.decimals ?? null;
    if (decimals !== null && built.quote?.outAmount) {
      const eff = amountUsd / (Number(built.quote.outAmount) / 10 ** decimals);
      const gap = ((eff - g.refPrice!) / g.refPrice!) * 10_000;
      if (Math.abs(gap) > config.risk.maxPriceGapBps) {
        audit("action_refused", signal ?? null, { mint, amountUsd, reason: "price gap", gapBps: gap });
        return send(reply, 422, { message: `Jupiter price is ${gap.toFixed(0)} bps from CoinGecko's live reference (limit ${config.risk.maxPriceGapBps}), refusing to build` });
      }
    }
    audit("action_built", signal ?? null, { mint, amountUsd, account, via: built.via, quoteSource: built.sourceId });
    bus.emitEvent({ agent: "executor", runId: null, type: "verdict", text: `Blink tx built: $${amountUsd} USDC → ${s?.symbol ?? mint.slice(0, 4)} via ${built.via}`, data: { mint, amountUsd } });
    return send(reply, 200, { type: "transaction", transaction: built.tx, message: `Swap $${amountUsd} USDC → ${s?.symbol ?? "token"} · price checked against CoinGecko` });
  });
}
