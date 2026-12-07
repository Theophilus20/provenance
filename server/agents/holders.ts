/**
 * Holder concentration, computed from raw balances instead of trusting a published percentage.
 *
 * A token account belongs either to a person's wallet or to a program (an AMM pool, a launchpad
 * bonding curve, a fee or buyback vault). Program accounts are program derived addresses, which by
 * construction sit OFF the ed25519 curve: no private key exists for them. A normal wallet is ON the
 * curve. That single onchain fact separates "the pool holds 80%" (normal for a fresh launch) from
 * "one person holds 80%" (they can dump on every buyer), without guessing from labels.
 */
import { PublicKey } from "@solana/web3.js";

export interface HolderRow {
  address: string;
  amount: number; // token units (already divided by decimals)
  label?: string | null;
}

export interface HolderAnalysis {
  supply: number;
  wallets: { address: string; pct: number; label: string | null }[];
  programs: { address: string; pct: number; label: string | null }[];
  top10WalletPct: number;
  largestWallet: { address: string; pct: number } | null;
  programPct: number;
  /** wallets holding near identical balances: a common sign of one buyer splitting across many wallets */
  lookalikeClusters: { pct: number; count: number }[];
  source: "coingecko" | "onchain";
}

const KNOWN_PROGRAM_LABEL = /pool|vault|raydium|pump|meteora|orca|lp\b|amm|curve|bonding|fee|buyback|treasury|burn|lock/i;
// the incinerator and the null address: tokens sent here are gone, not held by anyone
const BURN = new Set(["1nc1nerator11111111111111111111111111111111", "11111111111111111111111111111111"]);

export function isProgramOwned(address: string): boolean {
  try {
    return !PublicKey.isOnCurve(new PublicKey(address).toBytes());
  } catch {
    return false;
  }
}

export function analyzeHolders(rows: HolderRow[], supply: number, source: HolderAnalysis["source"]): HolderAnalysis | null {
  if (!(supply > 0) || !rows.length) return null;
  // one owner can hold several token accounts: add them up
  const byOwner = new Map<string, { amount: number; label: string | null }>();
  for (const r of rows) {
    if (!(r.amount > 0) || BURN.has(r.address)) continue;
    const cur = byOwner.get(r.address);
    byOwner.set(r.address, { amount: (cur?.amount ?? 0) + r.amount, label: cur?.label ?? r.label ?? null });
  }
  const all = [...byOwner.entries()].map(([address, v]) => ({ address, pct: (v.amount / supply) * 100, label: v.label })).sort((a, b) => b.pct - a.pct);
  const programs = all.filter((h) => isProgramOwned(h.address) || (h.label ? KNOWN_PROGRAM_LABEL.test(h.label) : false));
  const progSet = new Set(programs.map((p) => p.address));
  const wallets = all.filter((h) => !progSet.has(h.address));
  const top10WalletPct = wallets.slice(0, 10).reduce((a, h) => a + h.pct, 0);
  const programPct = programs.reduce((a, h) => a + h.pct, 0);

  // wallets whose balances match within 0.5% of each other, each holding a real share
  const clusters: { pct: number; count: number }[] = [];
  const pool = wallets.filter((w) => w.pct >= 0.3).slice(0, 40);
  const used = new Set<number>();
  for (let i = 0; i < pool.length; i++) {
    if (used.has(i)) continue;
    const group = [i];
    for (let j = i + 1; j < pool.length; j++) if (!used.has(j) && Math.abs(pool[j].pct - pool[i].pct) / pool[i].pct < 0.005) group.push(j);
    if (group.length >= 3) {
      group.forEach((k) => used.add(k));
      clusters.push({ count: group.length, pct: group.reduce((a, k) => a + pool[k].pct, 0) });
    }
  }
  return {
    supply,
    wallets: wallets.slice(0, 20),
    programs: programs.slice(0, 10),
    top10WalletPct,
    largestWallet: wallets[0] ? { address: wallets[0].address, pct: wallets[0].pct } : null,
    programPct,
    lookalikeClusters: clusters,
    source,
  };
}
