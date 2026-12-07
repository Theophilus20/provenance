import { test } from "node:test";
import assert from "node:assert/strict";
import { PublicKey } from "@solana/web3.js";
import { decodeMint } from "../server/solana/rpc.ts";

const SPL = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

function mint(opts: { mintAuth?: PublicKey; freeze?: PublicKey; supply: bigint; decimals: number }) {
  const b = Buffer.alloc(82);
  if (opts.mintAuth) {
    b.writeUInt32LE(1, 0);
    opts.mintAuth.toBuffer().copy(b, 4);
  }
  b.writeBigUInt64LE(opts.supply, 36);
  b.writeUInt8(opts.decimals, 44);
  b.writeUInt8(1, 45);
  if (opts.freeze) {
    b.writeUInt32LE(1, 46);
    opts.freeze.toBuffer().copy(b, 50);
  }
  return b;
}

test("renounced mint decodes with no authorities", () => {
  const s = decodeMint(mint({ supply: 1_000_000_000n, decimals: 6 }), SPL);
  assert.equal(s.program, "spl-token");
  assert.equal(s.mintAuthority, null);
  assert.equal(s.freezeAuthority, null);
  assert.equal(s.supply, 1000);
});

test("live authorities are detected", () => {
  const k = new PublicKey("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
  const s = decodeMint(mint({ mintAuth: k, freeze: k, supply: 5n, decimals: 0 }), SPL);
  assert.equal(s.mintAuthority, k.toBase58());
  assert.equal(s.freezeAuthority, k.toBase58());
});
