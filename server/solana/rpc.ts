import { Connection, PublicKey } from "@solana/web3.js";
import { config } from "../config.ts";
import { registerSource, type SourceRef } from "../lineage.ts";
import { agentContext, bus } from "../bus.ts";

export const connection = new Connection(config.solana.rpcUrl, { commitment: "confirmed" });

const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

async function rpcCall<T>(method: string, params: Record<string, unknown>, fn: () => Promise<T>): Promise<{ data: T | null; source: SourceRef; error?: string }> {
  const ctx = agentContext.getStore();
  const t0 = performance.now();
  let data: T | null = null;
  let error: string | undefined;
  try {
    data = await fn();
  } catch (e: any) {
    error = e?.message ?? String(e);
  }
  const latencyMs = Math.round(performance.now() - t0);
  const host = new URL(config.solana.rpcUrl).host;
  const source = registerSource(
    {
      provider: "solana-rpc",
      endpoint: method,
      url: `https://${host}#${method}`,
      params,
      fetchedAt: Date.now(),
      latencyMs,
      status: error ? 500 : 200,
      plan: "rpc",
      cache: false,
      viewUrl: params.address ? `https://solscan.io/account/${params.address}` : undefined,
    },
    data === null ? { error } : JSON.parse(JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v instanceof PublicKey ? v.toBase58() : v))),
  );
  bus.emitEvent({ agent: ctx?.agent ?? "system", runId: ctx?.runId ?? null, type: "call", text: `RPC ${method} ${params.address ?? ""}`.trim(), provider: "solana-rpc", endpoint: method, latencyMs, data: { sourceId: source.id, error } });
  return { data, source, error };
}

export const EXTENSION_NAMES: Record<number, string> = {
  1: "TransferFeeConfig", 3: "MintCloseAuthority", 4: "ConfidentialTransferMint", 6: "DefaultAccountState", 9: "NonTransferable",
  10: "InterestBearingConfig", 12: "PermanentDelegate", 14: "TransferHook", 16: "ConfidentialTransferFeeConfig", 18: "MetadataPointer",
  19: "TokenMetadata", 20: "GroupPointer", 21: "TokenGroup", 22: "GroupMemberPointer", 23: "TokenGroupMember", 24: "ConfidentialMintBurn",
  25: "ScaledUiAmount", 26: "Pausable",
};

export interface MintState {
  program: "spl-token" | "token-2022" | "unknown";
  mintAuthority: string | null;
  freezeAuthority: string | null;
  supplyRaw: string;
  decimals: number;
  supply: number;
  extensions: { type: number; name: string; detail?: Record<string, unknown> }[];
  transferFeeBps: number | null;
  permanentDelegate: string | null;
  transferHookProgram: string | null;
  defaultFrozen: boolean;
  paused: boolean | null;
}

const ZERO = "11111111111111111111111111111111";
const pk = (b: Buffer, off: number) => new PublicKey(b.subarray(off, off + 32)).toBase58();

/** Decode an SPL / Token-2022 mint straight from account bytes (no third-party parser). */
export function decodeMint(data: Buffer, owner: string): MintState {
  const program = owner === TOKEN_PROGRAM ? "spl-token" : owner === TOKEN_2022 ? "token-2022" : "unknown";
  const mintAuthority = data.readUInt32LE(0) === 1 ? pk(data, 4) : null;
  const supplyRaw = data.readBigUInt64LE(36);
  const decimals = data.readUInt8(44);
  const freezeAuthority = data.readUInt32LE(46) === 1 ? pk(data, 50) : null;
  const st: MintState = {
    program,
    mintAuthority,
    freezeAuthority,
    supplyRaw: supplyRaw.toString(),
    decimals,
    supply: Number(supplyRaw) / 10 ** decimals,
    extensions: [],
    transferFeeBps: null,
    permanentDelegate: null,
    transferHookProgram: null,
    defaultFrozen: false,
    paused: null,
  };
  if (program === "token-2022" && data.length > 166 && data.readUInt8(165) === 1) {
    let off = 166;
    while (off + 4 <= data.length) {
      const type = data.readUInt16LE(off);
      const len = data.readUInt16LE(off + 2);
      const body = data.subarray(off + 4, off + 4 + len);
      if (type === 0 && len === 0) break;
      const ext: MintState["extensions"][number] = { type, name: EXTENSION_NAMES[type] ?? `Extension#${type}` };
      try {
        if (type === 1 && len >= 108) {
          const newerBps = body.readUInt16LE(106);
          const maxFee = body.readBigUInt64LE(98);
          st.transferFeeBps = newerBps;
          ext.detail = { transferFeeBps: newerBps, maximumFee: maxFee.toString(), authority: pk(body, 0) };
        } else if (type === 12 && len >= 32) {
          const d = pk(body, 0);
          st.permanentDelegate = d === ZERO ? null : d;
          ext.detail = { delegate: st.permanentDelegate };
        } else if (type === 14 && len >= 64) {
          const prog = pk(body, 32);
          st.transferHookProgram = prog === ZERO ? null : prog;
          ext.detail = { authority: pk(body, 0), program: st.transferHookProgram };
        } else if (type === 6 && len >= 1) {
          st.defaultFrozen = body.readUInt8(0) === 2;
          ext.detail = { state: body.readUInt8(0) };
        } else if (type === 26 && len >= 33) {
          st.paused = body.readUInt8(32) === 1;
          ext.detail = { paused: st.paused };
        } else if (type === 3 && len >= 32) {
          ext.detail = { closeAuthority: pk(body, 0) };
        }
      } catch {}
      st.extensions.push(ext);
      off += 4 + len;
    }
  }
  return st;
}

export async function getMintState(mint: string) {
  const r = await rpcCall("getAccountInfo", { address: mint, encoding: "base64" }, async () => {
    const info = await connection.getAccountInfo(new PublicKey(mint));
    if (!info) return null;
    return { owner: info.owner.toBase58(), lamports: info.lamports, dataBase64: info.data.toString("base64"), length: info.data.length };
  });
  if (!r.data) return { state: null, source: r.source, error: r.error ?? "account not found" };
  return { state: decodeMint(Buffer.from(r.data.dataBase64, "base64"), r.data.owner), source: r.source };
}

export async function getLargestHolders(mint: string) {
  return rpcCall("getTokenLargestAccounts", { address: mint }, async () => {
    const res = await connection.getTokenLargestAccounts(new PublicKey(mint));
    return res.value.map((v) => ({ account: v.address.toBase58(), uiAmount: v.uiAmount, amount: v.amount }));
  });
}

/**
 * Every holder of a token, read straight from the chain: all token accounts of the mint, fetching only
 * the owner (bytes 32..64) and amount (bytes 64..72). Works for classic SPL and Token-2022 mints.
 * Used when CoinGecko has no holder data yet (brand new or tiny tokens).
 */
export async function getAllHolders(mint: string, program: "spl-token" | "token-2022" | "unknown", decimals: number) {
  const programId = program === "token-2022" ? TOKEN_2022 : TOKEN_PROGRAM;
  return rpcCall("getProgramAccounts", { address: mint, program: programId }, async () => {
    const filters: any[] = [{ memcmp: { offset: 0, bytes: mint } }];
    if (programId === TOKEN_PROGRAM) filters.unshift({ dataSize: 165 });
    const res = await Promise.race([
      connection.getProgramAccounts(new PublicKey(programId), { filters, dataSlice: { offset: 32, length: 40 } }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error("holder scan timed out")), 20_000)),
    ]);
    const byOwner = new Map<string, number>();
    for (const r of res) {
      const amt = Number(r.account.data.readBigUInt64LE(32)) / 10 ** decimals;
      if (!(amt > 0)) continue;
      const owner = new PublicKey(r.account.data.subarray(0, 32)).toBase58();
      byOwner.set(owner, (byOwner.get(owner) ?? 0) + amt);
    }
    return { accounts: res.length, holders: [...byOwner.entries()].map(([owner, amount]) => ({ owner, amount })).sort((a, b) => b.amount - a.amount) };
  });
}

/** Owner wallet of each token account: bytes 32..64 of an SPL token account hold the owner. */
export async function getLargestOwners(tokenAccounts: string[]): Promise<(string | null)[]> {
  const infos = await connection.getMultipleAccountsInfo(tokenAccounts.map((a) => new PublicKey(a)));
  return infos.map((i) => (i && i.data.length >= 64 ? new PublicKey(i.data.subarray(32, 64)).toBase58() : null));
}

export async function getRecentActivity(address: string, limit = 50) {
  return rpcCall("getSignaturesForAddress", { address, limit }, async () => {
    const sigs = await connection.getSignaturesForAddress(new PublicKey(address), { limit });
    return sigs.map((s) => ({ signature: s.signature, slot: s.slot, blockTime: s.blockTime, err: s.err ? true : false }));
  });
}

// network status is shown to every open tab; one shared answer every 30 seconds is plenty
let slotCache: { at: number; value: Promise<any> } | null = null;
export function getSlotInfo(): ReturnType<typeof readSlotInfo> {
  if (slotCache && Date.now() - slotCache.at < 30_000) return slotCache.value;
  const value = readSlotInfo();
  slotCache = { at: Date.now(), value };
  value.then((r) => r.error && (slotCache = null)).catch(() => (slotCache = null));
  return value;
}
async function readSlotInfo() {
  return rpcCall("getEpochInfo", {}, async () => {
    const [epoch, perf] = await Promise.all([connection.getEpochInfo(), connection.getRecentPerformanceSamples(5)]);
    const tps = perf.length ? perf.reduce((s, p) => s + p.numTransactions / p.samplePeriodSecs, 0) / perf.length : null;
    return { slot: epoch.absoluteSlot, epoch: epoch.epoch, slotIndex: epoch.slotIndex, slotsInEpoch: epoch.slotsInEpoch, tps };
  });
}

export async function getSolBalance(address: string) {
  return rpcCall("getBalance", { address }, async () => (await connection.getBalance(new PublicKey(address))) / 1e9);
}

export async function getTokenBalances(owner: string) {
  return rpcCall("getParsedTokenAccountsByOwner", { address: owner }, async () => {
    const out: { mint: string; uiAmount: number; decimals: number; program: string }[] = [];
    for (const programId of [TOKEN_PROGRAM, TOKEN_2022]) {
      const res = await connection.getParsedTokenAccountsByOwner(new PublicKey(owner), { programId: new PublicKey(programId) });
      for (const a of res.value) {
        const info: any = (a.account.data as any).parsed?.info;
        const ui = Number(info?.tokenAmount?.uiAmount ?? 0);
        if (ui > 0) out.push({ mint: info.mint, uiAmount: ui, decimals: info.tokenAmount.decimals, program: programId === TOKEN_PROGRAM ? "spl-token" : "token-2022" });
      }
    }
    return out;
  });
}

export function isValidPubkey(s: string) {
  try {
    const k = new PublicKey(s);
    return k.toBase58() === s;
  } catch {
    return false;
  }
}
