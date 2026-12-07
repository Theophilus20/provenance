import { config, PLAN_RANK, USDC_MINT } from "./config.ts";
import { CG } from "./coingecko/endpoints.ts";
import { getSolBalance, getTokenBalances } from "./solana/rpc.ts";

/** Treasury monitor: balances (CoinGecko wallet API on Analyst, RPC + CoinGecko prices otherwise), exposure and runway checks. */
export async function treasuryCheck(address: string, opts: { maxSinglePct?: number | string; minStablePct?: number | string; monthlyBurnUsd?: number | string } = {}) {
  const { maxSinglePct = 35, minStablePct = 30, monthlyBurnUsd = 0 } = opts;
  const holdings: { mint: string; symbol: string; amount: number; priceUsd: number | null; valueUsd: number | null; stable: boolean; sourceId: string | null }[] = [];
  const STABLES = new Set([USDC_MINT, "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", "USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB", "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo"]);
  let via = "rpc+coingecko";
  const wb = PLAN_RANK[config.coingecko.plan] >= PLAN_RANK.analyst ? await CG.walletBalances(address) : null;
  if (wb?.ok && Array.isArray(wb.data?.data)) {
    via = "coingecko wallet balances";
    for (const b of wb.data.data) {
      const a = b.attributes ?? b;
      const mint = a.token_address ?? a.address ?? "";
      holdings.push({ mint, symbol: a.symbol ?? "?", amount: Number(a.balance ?? a.amount ?? 0), priceUsd: Number(a.price_usd) || null, valueUsd: Number(a.value_usd ?? a.balance_usd) || null, stable: STABLES.has(mint), sourceId: wb.source?.id ?? null });
    }
  } else {
    const [sol, toks] = await Promise.all([getSolBalance(address), getTokenBalances(address)]);
    const mints = ["So11111111111111111111111111111111111111112", ...(toks.data ?? []).map((t) => t.mint)].slice(0, 30);
    const px = await CG.onchainTokenPrice(mints);
    const prices = px.data?.data?.attributes?.token_prices ?? {};
    const tinfo = await CG.tokensMulti(mints.slice(0, 30));
    const symOf = new Map<string, string>((tinfo.data?.data ?? []).map((t: any) => [t.attributes.address, t.attributes.symbol]));
    if (sol.data !== null) holdings.push({ mint: "So11111111111111111111111111111111111111112", symbol: "SOL", amount: sol.data, priceUsd: Number(prices["So11111111111111111111111111111111111111112"]) || null, valueUsd: sol.data * (Number(prices["So11111111111111111111111111111111111111112"]) || 0), stable: false, sourceId: px.source?.id ?? null });
    for (const t of toks.data ?? []) {
      const p = Number(prices[t.mint]) || null;
      holdings.push({ mint: t.mint, symbol: symOf.get(t.mint) ?? t.mint.slice(0, 4), amount: t.uiAmount, priceUsd: p, valueUsd: p ? p * t.uiAmount : null, stable: STABLES.has(t.mint), sourceId: px.source?.id ?? null });
    }
  }
  const total = holdings.reduce((s, h) => s + (h.valueUsd ?? 0), 0);
  holdings.sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0));
  const stableUsd = holdings.filter((h) => h.stable).reduce((s, h) => s + (h.valueUsd ?? 0), 0);
  const breaches: string[] = [];
  for (const h of holdings) if (!h.stable && total > 0 && ((h.valueUsd ?? 0) / total) * 100 > Number(maxSinglePct)) breaches.push(`${h.symbol} is ${(((h.valueUsd ?? 0) / total) * 100).toFixed(1)}% of treasury (limit ${maxSinglePct}%)`);
  if (total > 0 && (stableUsd / total) * 100 < Number(minStablePct)) breaches.push(`stablecoins are ${((stableUsd / total) * 100).toFixed(1)}% of treasury (minimum ${minStablePct}%)`);
  const burn = Number(monthlyBurnUsd);
  const runwayMonths = burn > 0 ? stableUsd / burn : null;
  return { address, via, totalUsd: total, stableUsd, stablePct: total ? (stableUsd / total) * 100 : null, runwayMonths, holdings, breaches, unpriced: holdings.filter((h) => h.valueUsd === null).length };
}
