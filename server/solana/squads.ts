import * as multisig from "@sqds/multisig";
import { AddressLookupTableAccount, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { connection } from "./rpc.ts";
import { swapInstructions } from "./jupiter.ts";
import { USDC_MINT } from "../config.ts";

const toIx = (ix: any) =>
  new TransactionInstruction({
    programId: new PublicKey(ix.programId),
    keys: ix.accounts.map((a: any) => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })),
    data: Buffer.from(ix.data, "base64"),
  });

async function loadAlts(addrs: string[]) {
  const out: AddressLookupTableAccount[] = [];
  for (const a of addrs) {
    const r = await connection.getAddressLookupTable(new PublicKey(a));
    if (r.value) out.push(r.value);
  }
  return out;
}

/**
 * Draft a Squads v4 vault proposal that swaps treasury USDC into `mint` (or `mint` → USDC
 * when direction = "sell"). Returns a transaction for a multisig member to sign that
 * creates the vault transaction, the proposal, and casts the member's approval.
 * Execution still needs threshold approvals in Squads, nothing moves on our signature.
 */
export async function draftSquadsSwap(opts: { multisig: string; member: string; mint: string; amountRaw: string; direction: "buy" | "sell"; memo?: string; vaultIndex?: number }) {
  const multisigPda = new PublicKey(opts.multisig);
  const member = new PublicKey(opts.member);
  const vaultIndex = opts.vaultIndex ?? 0;
  const msAcc = await multisig.accounts.Multisig.fromAccountAddress(connection, multisigPda);
  const isMember = msAcc.members.some((m) => m.key.equals(member));
  if (!isMember) throw new Error("signer is not a member of this multisig");
  const transactionIndex = BigInt(msAcc.transactionIndex.toString()) + 1n;
  const [vaultPda] = multisig.getVaultPda({ multisigPda, index: vaultIndex });
  const [inputMint, outputMint] = opts.direction === "buy" ? [USDC_MINT, opts.mint] : [opts.mint, USDC_MINT];
  const sw = await swapInstructions(inputMint, outputMint, opts.amountRaw, vaultPda.toBase58(), 100);
  if (!sw.ix) throw new Error(`Jupiter: ${sw.error}`);
  const j = sw.ix;
  // compute-budget instructions cannot run inside a vault CPI, the outer tx carries those
  const inner = [...(j.setupInstructions ?? []).map(toIx), toIx(j.swapInstruction), ...(j.cleanupInstruction ? [toIx(j.cleanupInstruction)] : [])];
  const alts = await loadAlts(j.addressLookupTableAddresses ?? []);
  const { blockhash } = await connection.getLatestBlockhash();
  const vaultMessage = new TransactionMessage({ payerKey: vaultPda, recentBlockhash: blockhash, instructions: inner });

  const createIx = multisig.instructions.vaultTransactionCreate({
    multisigPda,
    transactionIndex,
    creator: member,
    vaultIndex,
    ephemeralSigners: 0,
    transactionMessage: vaultMessage,
    addressLookupTableAccounts: alts,
    memo: opts.memo?.slice(0, 120),
  });
  const proposalIx = multisig.instructions.proposalCreate({ multisigPda, transactionIndex, creator: member });
  const approveIx = multisig.instructions.proposalApprove({ multisigPda, transactionIndex, member });
  const outer = new TransactionMessage({ payerKey: member, recentBlockhash: blockhash, instructions: [createIx, proposalIx, approveIx] }).compileToV0Message();
  const tx = new VersionedTransaction(outer);
  const bytes = tx.serialize();
  return {
    transaction: Buffer.from(bytes).toString("base64"),
    bytes: bytes.length,
    transactionIndex: transactionIndex.toString(),
    vault: vaultPda.toBase58(),
    threshold: msAcc.threshold,
    members: msAcc.members.length,
    quote: { inAmount: sw.quote?.inAmount, outAmount: sw.quote?.outAmount, route: (sw.quote?.routePlan ?? []).map((r: any) => r.swapInfo?.label) },
    squadsUrl: `https://app.squads.so/squads/${opts.multisig}/transactions`,
    quoteSourceId: sw.source?.id,
  };
}
