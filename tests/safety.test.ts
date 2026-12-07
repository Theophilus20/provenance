import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import { analyzeHolders, isProgramOwned } from "../server/agents/holders.ts";
import { fuse, type SafetyCheck } from "../server/agents/arbiter.ts";

const wallet = () => Keypair.generate().publicKey.toBase58(); // keypair addresses sit on the curve
const POOL = "5YxQFdt3Tr9zJLvkFccqXVUwhdTWJQc1fFg2YPbxvxeD"; // a program derived address (off curve)

test("program owned addresses are told apart from personal wallets", () => {
  assert.equal(isProgramOwned(POOL), true);
  assert.equal(isProgramOwned(wallet()), false);
});

test("a pool holding most of the supply is fine, one wallet holding it is not", () => {
  const supply = 1_000_000;
  const poolHeavy = analyzeHolders([{ address: POOL, amount: 800_000 }, ...Array.from({ length: 10 }, () => ({ address: wallet(), amount: 5_000 }))], supply, "coingecko")!;
  assert.ok(poolHeavy.programPct >= 79.9);
  assert.ok(poolHeavy.top10WalletPct <= 5.01);
  assert.ok((poolHeavy.largestWallet?.pct ?? 0) < 1);

  const whale = analyzeHolders([{ address: POOL, amount: 90_000 }, { address: wallet(), amount: 905_900 }, { address: wallet(), amount: 1_000 }], supply, "coingecko")!;
  assert.ok((whale.largestWallet?.pct ?? 0) > 90, "the 90% wallet is caught");
});

test("many wallets with matching balances are flagged as one buyer split up", () => {
  const supply = 1_000_000;
  const rows = [...Array.from({ length: 6 }, () => ({ address: wallet(), amount: 30_000 + Math.random() * 50 })), { address: wallet(), amount: 2_000 }];
  const ha = analyzeHolders(rows, supply, "coingecko")!;
  const cl = ha.lookalikeClusters[0];
  assert.ok(cl && cl.count >= 6, "cluster found");
  assert.ok(cl.pct > 17);
});

test("the safety gate keeps a bullish token at Watch until every check is proven", () => {
  const report = (agent: string, scores: Record<string, number>) => ({ agent, ok: true, ms: 1, summary: "", evidence: [], scores, flags: [], gaps: [], details: {} }) as any;
  const reports = [report("chartist", { trend: 0.9, momentum: 0.8, structure: 0.7 }), report("flow", { flow: 0.8, liquidity: 0.7 }), report("sentinel", { security: 0.9, holders: 0.6 }), report("narrative", { narrative: 0.6, relative: 0.9 })];
  const proven: SafetyCheck[] = ["mint", "holders", "sell", "sellers", "age", "liquidity"].map((key) => ({ key, label: key, proven: true, detail: "" }));
  const ok = fuse(reports, [], "normal", proven);
  const oneUnknown = fuse(reports, [], "normal", proven.map((c) => (c.key === "holders" ? { ...c, proven: false } : c)));
  assert.notEqual(oneUnknown.verdict, "ACTIONABLE", "an unproven holder spread blocks a buy call");
  assert.ok(oneUnknown.confidence < ok.confidence, "unproven checks lower confidence");
  assert.ok(oneUnknown.reasons.some((r) => /not proven/i.test(r)));
});
