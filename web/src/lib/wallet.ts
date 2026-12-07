import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import { WALLET_ICONS } from "./walletIcons";

/**
 * Wallet layer. Desktop: any Wallet Standard wallet is discovered automatically
 * (Phantom, Solflare, Backpack, OKX, and more), with injected providers as a fallback.
 * Mobile: if no wallet is injected, Provenance opens inside the wallet's own
 * in-app browser through its universal link, where connecting and signing work natively.
 * Keys never leave the wallet; every transaction is approved in the wallet UI.
 */

export interface WalletEntry {
  name: string;
  icon: string | null;
  color: string;
  detected: boolean;
  standard?: Wallet;
  legacy?: any;
  deepLink?: (url: string) => string;
  install: string;
}

const CATALOG: { name: string; color: string; icon?: string; install: string; deepLink?: (url: string) => string; legacy?: () => any }[] = [
  { name: "Phantom", icon: WALLET_ICONS.phantom, color: "#ab9ff2", install: "https://phantom.app/download", deepLink: (u) => `https://phantom.app/ul/browse/${encodeURIComponent(u)}?ref=${encodeURIComponent(new URL(u).origin)}`, legacy: () => (window as any).phantom?.solana },
  { name: "Solflare", icon: WALLET_ICONS.solflare, color: "#fc7227", install: "https://solflare.com/download", deepLink: (u) => `https://solflare.com/ul/v1/browse/${encodeURIComponent(u)}?ref=${encodeURIComponent(new URL(u).origin)}`, legacy: () => ((window as any).solflare?.isSolflare ? (window as any).solflare : null) },
  { name: "Backpack", icon: WALLET_ICONS.backpack, color: "#e33e3f", install: "https://backpack.app/downloads", deepLink: (u) => `https://backpack.app/ul/v1/browse/${encodeURIComponent(u)}?ref=${encodeURIComponent(new URL(u).origin)}`, legacy: () => (window as any).backpack?.solana },
  { name: "OKX Wallet", icon: WALLET_ICONS.okx, color: "#111111", install: "https://www.okx.com/web3", deepLink: (u) => `okx://wallet/dapp/url?dappUrl=${encodeURIComponent(u)}`, legacy: () => (window as any).okxwallet?.solana },
  { name: "Coinbase Wallet", icon: WALLET_ICONS.coinbase, color: "#0052ff", install: "https://www.coinbase.com/wallet", deepLink: (u) => `https://go.cb-w.com/dapp?cb_url=${encodeURIComponent(u)}`, legacy: () => (window as any).coinbaseSolana },
  { name: "Trust Wallet", icon: WALLET_ICONS.trust, color: "#3375bb", install: "https://trustwallet.com/download", deepLink: (u) => `https://link.trustwallet.com/open_url?coin_id=501&url=${encodeURIComponent(u)}` },
];

export const isMobile = () => /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

function standardWallets(): Wallet[] {
  try {
    return getWallets()
      .get()
      .filter((w) => w.chains.some((c) => c.startsWith("solana:")) && "standard:connect" in w.features && ("solana:signAndSendTransaction" in w.features || "solana:signTransaction" in w.features));
  } catch {
    return [];
  }
}

export function onWalletsChanged(cb: () => void) {
  try {
    const api = getWallets();
    const a = api.on("register", cb), b = api.on("unregister", cb);
    return () => (a(), b());
  } catch {
    return () => {};
  }
}

export function listWallets(): WalletEntry[] {
  const std = standardWallets();
  const out: WalletEntry[] = [];
  for (const w of std) {
    const cat = CATALOG.find((c) => w.name.toLowerCase().startsWith(c.name.toLowerCase().split(" ")[0]));
    out.push({ name: w.name, icon: w.icon ?? cat?.icon ?? null, color: cat?.color ?? "#64748b", detected: true, standard: w, deepLink: cat?.deepLink, install: cat?.install ?? "" });
  }
  for (const c of CATALOG) {
    if (out.some((o) => o.name.toLowerCase().startsWith(c.name.toLowerCase().split(" ")[0]))) continue;
    const legacy = c.legacy?.();
    out.push({ name: c.name, icon: c.icon ?? null, color: c.color, detected: Boolean(legacy), legacy: legacy ?? undefined, deepLink: c.deepLink, install: c.install });
  }
  return out.sort((a, b) => Number(b.detected) - Number(a.detected));
}

let active: { entry: WalletEntry; account?: WalletAccount; address: string } | null = null;

export async function connect(entry: WalletEntry): Promise<string | null> {
  if (!entry.detected) {
    if (isMobile() && entry.deepLink) {
      // reopen this exact page inside the wallet's browser, where it can connect natively
      location.href = entry.deepLink(location.href);
      return null;
    }
    window.open(entry.install, "_blank", "noopener");
    return null;
  }
  if (entry.standard) {
    const res = await (entry.standard.features["standard:connect"] as any).connect();
    const account: WalletAccount | undefined = res?.accounts?.[0] ?? entry.standard.accounts[0];
    if (!account) throw new Error(`${entry.name} did not share an account`);
    active = { entry, account, address: account.address };
  } else {
    const r = await entry.legacy.connect();
    const address = (r?.publicKey ?? entry.legacy.publicKey)?.toBase58?.();
    if (!address) throw new Error(`${entry.name} did not share an account`);
    active = { entry, address };
  }
  localStorage.setItem("provenance-wallet", entry.name);
  return active.address;
}

export async function disconnect() {
  try {
    if (active?.entry.standard && "standard:disconnect" in active.entry.standard.features) await (active.entry.standard.features["standard:disconnect"] as any).disconnect();
    else await active?.entry.legacy?.disconnect?.();
  } catch {}
  active = null;
  localStorage.removeItem("provenance-wallet");
}

export const activeWallet = () => active;

const b64ToBytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/** The wallet shows the full transaction and the user approves it there. */
export async function signAndSend(txBase64: string): Promise<string> {
  if (!active) throw new Error("Connect a wallet first");
  const bytes = b64ToBytes(txBase64);
  if (active.entry.standard) {
    const f = active.entry.standard.features as any;
    if (f["solana:signAndSendTransaction"]) {
      const [res] = await f["solana:signAndSendTransaction"].signAndSendTransaction({ account: active.account, chain: "solana:mainnet", transaction: bytes });
      return bs58.encode(res.signature);
    }
    throw new Error(`${active.entry.name} cannot send transactions from here`);
  }
  const r = await active.entry.legacy.signAndSendTransaction(VersionedTransaction.deserialize(bytes));
  return r.signature;
}
