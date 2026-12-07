import { learnedWeights, FAMILIES } from "../store/signals.ts";
import { clamp, type AgentReport, type Family, type RiskFlag } from "./types.ts";

export interface Fusion {
  composite: number;
  confidence: number;
  direction: "long" | "avoid" | "watch";
  verdict: "ACTIONABLE" | "WATCH" | "REJECTED";
  regime: string;
  contributions: { family: Family; score: number | null; weight: number; learnedMean: number; samples: number; contribution: number }[];
  confidenceParts: { coverage: number; agreement: number; conviction: number; reliability: number; consistency: number };
  reasons: string[];
  /** every check that must be PROVEN before a buy call; unknown counts as not proven */
  safety: SafetyCheck[];
}

export interface SafetyCheck {
  key: string;
  label: string;
  proven: boolean;
  detail: string;
}

const RISK_WORDS: Record<string, string> = {
  WHALE_WALLET: "one wallet holds too much of the supply", CONCENTRATION: "the supply sits in a few wallets", BUNDLED_WALLETS: "many wallets hold matching balances",
  FEW_SELLERS: "almost nobody is selling", THIN_LIQUIDITY: "too little liquidity", DRAINED: "the pool is nearly empty", NO_SELL_ROUTE: "there is no way to sell it back",
  SELL_TRAP: "selling back loses too much", PRICE_GAP: "the trade price is far from CoinGecko's price", NO_ROUTE: "there is no trade route",
  MINT_AUTHORITY: "new tokens can still be created", FREEZE_AUTHORITY: "holders can be frozen", HONEYPOT: "it is flagged as a honeypot",
  PERMANENT_DELEGATE: "someone can move any holder's tokens", DEFAULT_FROZEN: "new holders start frozen", PAUSED: "transfers are paused", TRANSFER_FEE: "every transfer is taxed",
};

export function fuse(reports: AgentReport[], flags: RiskFlag[], regime: string, safety: SafetyCheck[] = []): Fusion {
  const scores: Partial<Record<Family, number | null>> = {};
  for (const r of reports) for (const [k, v] of Object.entries(r.scores)) scores[k as Family] = v ?? null;
  const W = learnedWeights(regime);
  let num = 0, den = 0, totalW = 0;
  const contributions: Fusion["contributions"] = [];
  for (const f of FAMILIES) {
    const w = W[f].weight;
    totalW += w;
    const s = scores[f];
    if (s === null || s === undefined || !Number.isFinite(s)) {
      contributions.push({ family: f, score: null, weight: w, learnedMean: W[f].mean, samples: W[f].n, contribution: 0 });
      continue;
    }
    num += w * s;
    den += w;
    contributions.push({ family: f, score: +s.toFixed(3), weight: +w.toFixed(4), learnedMean: +W[f].mean.toFixed(3), samples: W[f].n, contribution: 0 });
  }
  const composite = den ? num / den : 0;
  for (const c of contributions) if (c.score !== null) c.contribution = +((c.weight * c.score) / den).toFixed(4);

  const coverage = den / totalW;
  const withData = contributions.filter((c) => c.score !== null);
  const agreeW = withData.filter((c) => Math.sign(c.score!) === Math.sign(composite) || Math.abs(c.score!) < 0.1).reduce((a, c) => a + c.weight, 0);
  const agreement = den ? agreeW / den : 0;
  const conviction = Math.min(1, Math.abs(composite) / 0.5);
  const reliability = den ? withData.reduce((a, c) => a + c.weight * c.learnedMean, 0) / den : 0.5;
  const consistency = flags.some((f) => f.code.startsWith("XCHECK") || f.code === "PRICE_GAP") ? 0.6 : 1;
  // unproven safety checks pull confidence down: a strong chart on an unverified token is not a confident call
  const provenShare = safety.length ? safety.filter((s) => s.proven).length / safety.length : 1;
  const confidence = clamp(Math.pow(coverage, 0.7) * (0.4 + 0.6 * agreement) * (0.35 + 0.65 * conviction) * (0.75 + 0.5 * reliability) * consistency * (0.45 + 0.55 * provenShare), 0, 0.95);

  const blocks = flags.filter((f) => f.severity === "block");
  const direction: Fusion["direction"] = blocks.length ? "avoid" : composite > 0.15 ? "long" : composite < -0.15 ? "avoid" : "watch";
  const unproven = safety.filter((s) => !s.proven);
  // fail closed: Actionable needs every safety check proven, not merely nothing bad found
  const verdict: Fusion["verdict"] = blocks.length ? "REJECTED" : direction === "long" && confidence >= 0.45 && !unproven.length ? "ACTIONABLE" : "WATCH";
  const reasons: string[] = [];
  const fam = (f: string) => (f === "relative" ? "relative strength" : f === "flow" ? "order flow" : f);
  // 1. the decision in one line
  if (blocks.length) reasons.push(`Rejected because ${[...new Set(blocks.map((b) => RISK_WORDS[b.code] ?? b.code.toLowerCase().replace(/_/g, " ")))].join(", ")}.`);
  else if (verdict === "ACTIONABLE") reasons.push(`Actionable: the signals lean bullish with ${(confidence * 100).toFixed(0)}% confidence and every safety check is proven.`);
  else if (unproven.length) reasons.push(`Watch, not a buy: ${unproven.length} of ${safety.length} safety checks are not proven yet.`);
  else reasons.push(`Watch: the evidence is ${direction === "avoid" ? "bearish" : "mixed"} (score ${composite >= 0 ? "+" : "−"}${Math.abs(composite).toFixed(2)}).`);
  // 2. every blocking finding with its real numbers
  for (const bf of blocks) reasons.push(`${String(bf.message).replace(/\.?$/, ".")}`);
  // 3. what is not proven, and why
  for (const u of unproven) reasons.push(`Not proven: ${u.label.toLowerCase()} (${u.detail}).`);
  // 4. what data is missing
  const missing = contributions.filter((c) => c.score === null).map((c) => fam(c.family));
  if (missing.length) reasons.push(`No data yet for ${missing.join(", ")}${missing.some((m) => ["trend", "momentum", "structure"].includes(m)) ? ", the token is too new for a chart" : ""}, so only ${(coverage * 100).toFixed(0)}% of the checks count.`);
  if (agreement < 0.6) reasons.push(`The agents disagree: only ${(agreement * 100).toFixed(0)}% of the evidence points the same way.`);
  if (direction === "long" && confidence < 0.45) reasons.push(`Leans bullish, but confidence of ${(confidence * 100).toFixed(0)}% is below the 45% needed.`);
  // 5. how confidence was worked out
  reasons.push(`Confidence ${(confidence * 100).toFixed(0)}%: ${(coverage * 100).toFixed(0)}% data coverage, ${(agreement * 100).toFixed(0)}% agreement, ${safety.filter((x) => x.proven).length} of ${safety.length} safety checks proven${consistency < 1 ? ", sources disagree on price" : ""}.`);
  // 6. what weighed most, and in which direction
  const top = [...withData].sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution)).slice(0, 4);
  if (top.length) reasons.push(`Weighed most: ${top.map((t) => `${fam(t.family)} ${t.score! >= 0 ? "+" : "−"}${Math.abs(t.score!).toFixed(2)} (${t.score! > 0.1 ? "for" : t.score! < -0.1 ? "against" : "neutral"})`).join(", ")}.`);
  return {
    composite: +composite.toFixed(4),
    confidence: +confidence.toFixed(4),
    direction,
    verdict,
    regime,
    contributions,
    confidenceParts: { coverage: +coverage.toFixed(3), agreement: +agreement.toFixed(3), conviction: +conviction.toFixed(3), reliability: +reliability.toFixed(3), consistency },
    reasons,
    safety,
  };
}
