import { CG, type FlatPool } from "../coingecko/endpoints.ts";
import { derived, fromSource, type Evidence, type SourceRef } from "../lineage.ts";
import { config } from "../config.ts";
import { clamp, num, thought, type AgentReport, type RiskFlag } from "./types.ts";

export interface FlowDetails {
  windows: { w: string; buys: number | null; sells: number | null; buyers: number | null; sellers: number | null; volUsd: number | null; priceChg: number | null }[];
  volAccel: number | null;
  turnover: number | null;
  liqToMcap: number | null;
  tape: { n: number; buyUsd: number; sellUsd: number; netUsd: number; whales: { side: string; usd: number; t: number; tx: string; from: string | null }[]; medianUsd: number | null; spanMin: number | null };
  smartMoney: { address: string; realizedPnlUsd: number | null; unrealizedPnlUsd: number | null; label: string | null }[];
}

export async function flow(pool: FlatPool, poolSource: SourceRef, poolBody: unknown, mint: string): Promise<Omit<AgentReport<FlowDetails>, "agent" | "ms" | "ok">> {
  const evidence: Evidence[] = [];
  const flags: RiskFlag[] = [];
  const gaps: string[] = [];
  const P = "data.attributes.";

  const reserve = fromSource(poolSource, poolBody, P + "reserve_in_usd", "liquidity_usd", "Pool liquidity", "usd");
  const v24 = fromSource(poolSource, poolBody, P + "volume_usd.h24", "volume_24h", "24h volume", "usd");
  const v1 = fromSource(poolSource, poolBody, P + "volume_usd.h1", "volume_1h", "1h volume", "usd");
  const fdv = fromSource(poolSource, poolBody, P + "fdv_usd", "fdv_usd", "FDV", "usd");
  const mc = fromSource(poolSource, poolBody, P + "market_cap_usd", "mcap_usd", "Market cap", "usd");
  const ch1 = fromSource(poolSource, poolBody, P + "price_change_percentage.h1", "chg_1h", "1h price change", "pct");
  const ch24 = fromSource(poolSource, poolBody, P + "price_change_percentage.h24", "chg_24h", "24h price change", "pct");
  const b1 = fromSource(poolSource, poolBody, P + "transactions.h1.buys", "buys_1h", "Buys (1h)", "count");
  const s1 = fromSource(poolSource, poolBody, P + "transactions.h1.sells", "sells_1h", "Sells (1h)", "count");
  const by1 = fromSource(poolSource, poolBody, P + "transactions.h1.buyers", "buyers_1h", "Unique buyers (1h)", "count");
  const sl1 = fromSource(poolSource, poolBody, P + "transactions.h1.sellers", "sellers_1h", "Unique sellers (1h)", "count");
  evidence.push(reserve, v24, v1, fdv, mc, ch1, ch24, b1, s1, by1, sl1);

  // many buyers but almost nobody able to sell is the signature of a sell restricted token (honeypot)
  {
    const b24 = num(pool.tx?.h24?.buyers), s24 = num(pool.tx?.h24?.sellers);
    // healthy markets usually show at least 1 seller for every 3 to 5 buyers; almost none means most holders cannot or do not sell
    if (b24 !== null && s24 !== null && b24 >= 50 && s24 / b24 < 0.15) {
      const severe = s24 / b24 < 0.06;
      const ev = derived("seller_ratio_24h", "Sellers vs buyers (24h)", `${s24} sellers vs ${b24} buyers`, "text", "unique wallets that sold against unique wallets that bought in the last 24 hours", poolSource.id);
      evidence.push(ev);
      flags.push({ code: "FEW_SELLERS", severity: severe ? "block" : "warn", message: severe ? `Only ${s24} wallets sold against ${b24} buyers in 24h: almost nobody is selling, a classic sign of a trap or a coordinated pump` : `Only ${s24} wallets sold against ${b24} buyers in 24h, fewer sellers than a healthy market`, evidence: [ev.id] });
    }
  }
  if (pool.reserveUsd !== null && pool.reserveUsd < config.risk.minLiquidityUsd) flags.push({ code: "THIN_LIQUIDITY", severity: "block", message: `Liquidity $${Math.round(pool.reserveUsd).toLocaleString()} is below the $${config.risk.minLiquidityUsd.toLocaleString()} policy minimum`, evidence: [reserve.id] });

  const windows = (["m5", "m15", "m30", "h1", "h6", "h24"] as const).map((w) => ({
    w,
    buys: num(pool.tx?.[w]?.buys),
    sells: num(pool.tx?.[w]?.sells),
    buyers: num(pool.tx?.[w]?.buyers),
    sellers: num(pool.tx?.[w]?.sellers),
    volUsd: pool.volume[w],
    priceChg: pool.change[w],
  }));
  const volAccel = pool.volume.h1 !== null && pool.volume.h24 ? (pool.volume.h1 * 24) / pool.volume.h24 : null;
  if (volAccel !== null) evidence.push(derived("vol_accel", "Volume acceleration (1h vs 24h avg)", volAccel, "ratio", "volume_usd.h1 × 24 / volume_usd.h24", poolSource.id, [v1.id, v24.id]));
  const turnover = pool.volume.h24 !== null && pool.reserveUsd ? pool.volume.h24 / pool.reserveUsd : null;
  if (turnover !== null) evidence.push(derived("turnover", "Liquidity turnover (24h vol / liquidity)", turnover, "ratio", "volume_usd.h24 / reserve_in_usd", poolSource.id, [v24.id, reserve.id]));
  const liqToMcap = pool.reserveUsd && (pool.mcapUsd ?? pool.fdvUsd) ? pool.reserveUsd / (pool.mcapUsd ?? pool.fdvUsd)! : null;
  if (liqToMcap !== null) evidence.push(derived("liq_to_mcap", "Liquidity / market cap", liqToMcap * 100, "pct", "reserve_in_usd / (market_cap_usd ?? fdv_usd)", poolSource.id, [reserve.id]));
  const buyRatio1h = pool.tx?.h1 ? num(pool.tx.h1.buys)! / Math.max(1, num(pool.tx.h1.buys)! + num(pool.tx.h1.sells)!) : null;
  if (buyRatio1h !== null && Number.isFinite(buyRatio1h)) evidence.push(derived("buy_ratio_1h", "Buy share of trades (1h)", buyRatio1h * 100, "pct", "buys / (buys + sells), 1h window", poolSource.id, [b1.id, s1.id]));

  // ── tape: last trades on this pool ──
  const [trades, traders] = await Promise.all([CG.poolTrades(pool.address), CG.topTraders(mint)]);
  const tape: FlowDetails["tape"] = { n: 0, buyUsd: 0, sellUsd: 0, netUsd: 0, whales: [], medianUsd: null, spanMin: null };
  if (trades.ok && trades.source) {
    const rows: any[] = trades.data?.data ?? [];
    const sizes: number[] = [];
    let tMin = Infinity, tMax = -Infinity;
    for (const x of rows) {
      const a = x.attributes;
      const usd = Number(a.volume_in_usd) || 0;
      const t = Date.parse(a.block_timestamp);
      tMin = Math.min(tMin, t);
      tMax = Math.max(tMax, t);
      sizes.push(usd);
      if (a.kind === "buy") tape.buyUsd += usd;
      else tape.sellUsd += usd;
    }
    tape.n = rows.length;
    tape.netUsd = tape.buyUsd - tape.sellUsd;
    sizes.sort((a, b) => a - b);
    tape.medianUsd = sizes.length ? sizes[Math.floor(sizes.length / 2)] : null;
    tape.spanMin = rows.length > 1 ? (tMax - tMin) / 60000 : null;
    const p95 = sizes.length ? sizes[Math.floor(sizes.length * 0.95)] : Infinity;
    const whaleCut = Math.max(5000, p95);
    tape.whales = rows
      .filter((x) => Number(x.attributes.volume_in_usd) >= whaleCut)
      .slice(0, 12)
      .map((x) => ({ side: x.attributes.kind, usd: Number(x.attributes.volume_in_usd), t: Date.parse(x.attributes.block_timestamp), tx: x.attributes.tx_hash, from: x.attributes.tx_from_address ?? null }));
    const sid = trades.source.id;
    evidence.push(derived("tape_net_usd", `Net taker flow (last ${tape.n} trades${tape.spanMin ? `, ${tape.spanMin.toFixed(0)}m` : ""})`, tape.netUsd, "usd", "Σ buy volume_in_usd − Σ sell volume_in_usd over returned trades", sid));
    evidence.push(derived("tape_whales", `Whale trades (≥ $${Math.round(whaleCut).toLocaleString()})`, tape.whales.length, "count", "trades with volume_in_usd ≥ max($5k, p95 size)", sid));
    if (tape.medianUsd !== null) evidence.push(derived("tape_median", "Median trade size", tape.medianUsd, "usd", "median volume_in_usd of returned trades", sid));
    thought("flow", `tape: ${tape.n} trades, net ${tape.netUsd >= 0 ? "+" : ""}$${Math.round(tape.netUsd).toLocaleString()}, ${tape.whales.length} whale prints`);
  } else gaps.push(`trades: ${trades.error}`);

  const smartMoney: FlowDetails["smartMoney"] = [];
  if (traders.ok && traders.source) {
    const list: any[] = traders.data?.data?.attributes?.traders ?? traders.data?.data ?? [];
    for (const t of list.slice(0, 10)) {
      const a = t.attributes ?? t;
      smartMoney.push({ address: a.address ?? a.wallet_address, realizedPnlUsd: num(a.realized_pnl_usd), unrealizedPnlUsd: num(a.unrealized_pnl_usd), label: a.label ?? a.name ?? null });
    }
    if (smartMoney.length) {
      const stillHolding = smartMoney.filter((s) => (s.unrealizedPnlUsd ?? 0) !== 0).length;
      evidence.push(derived("smart_money_holding", "Top-PnL traders still holding", (stillHolding / smartMoney.length) * 100, "pct", `share of top ${smartMoney.length} realized-PnL traders with non-zero unrealized PnL`, traders.source.id));
    }
  } else gaps.push(`top traders: ${traders.error}`);

  // ── scores ──
  let flowScore: number | null = null;
  const parts: number[] = [];
  if (buyRatio1h !== null && Number.isFinite(buyRatio1h)) parts.push(clamp((buyRatio1h - 0.5) * 4));
  if (pool.tx?.h1?.buyers && pool.tx?.h1?.sellers) parts.push(clamp((num(pool.tx.h1.buyers)! / Math.max(1, num(pool.tx.h1.sellers)!) - 1) * 1.5));
  if (tape.n > 10 && tape.buyUsd + tape.sellUsd > 0) parts.push(clamp((tape.netUsd / (tape.buyUsd + tape.sellUsd)) * 2));
  if (volAccel !== null) parts.push(clamp((volAccel - 1) / 2) * Math.sign(pool.change.h1 ?? 0));
  if (parts.length) flowScore = clamp(parts.reduce((a, b) => a + b, 0) / parts.length);
  let liquidity: number | null = null;
  if (pool.reserveUsd !== null) {
    const depth = clamp((Math.log10(Math.max(pool.reserveUsd, 1)) - 4.5) / 1.5); // $30k → 0, ~$1M → +1
    const lm = liqToMcap !== null ? clamp((liqToMcap - 0.03) * 10) : 0;
    liquidity = clamp(depth * 0.7 + lm * 0.3);
  }
  const summary = `liquidity ${reserve.display} · 24h volume ${v24.display} · buyers ${buyRatio1h !== null ? (buyRatio1h * 100).toFixed(0) + "%" : "n/a"} of last hour · volume pace ${volAccel?.toFixed(2) ?? "n/a"}× · net buying ${tape.n ? (tape.netUsd >= 0 ? "+" : "−") + "$" + Math.abs(Math.round(tape.netUsd)).toLocaleString() : "n/a"}`;
  return { summary, evidence, scores: { flow: flowScore, liquidity }, flags, gaps, details: { windows, volAccel, turnover, liqToMcap, tape, smartMoney } };
}
