import type { Evidence } from "../lineage.ts";

/**
 * Grounding verifier. Every numeric token in a generated claim must match a value
 * in the evidence it cites (or, failing that, any evidence in the package) within
 * a rounding tolerance. Claims that fail are marked unverified and kept out of the
 * "verified" memo, the model can write prose, but it cannot introduce numbers.
 */

export interface Claim { text: string; evidence_ids: string[] }
export interface VerifiedClaim extends Claim { verified: boolean; numbers: { raw: string; value: number; matched: string | null }[]; reason?: string }

const NUM_RE = /[-−+]?\$?\d[\d,]*(?:\.\d+)?\s*(?:[kKmMbB](?![a-zA-Z])|%|bps|x|×)?/g;

function parseNum(raw: string): number | null {
  let s = raw.replace(/[−]/g, "-").replace(/[$,\s]/g, "");
  let mult = 1;
  if (/[kK]$/.test(s)) { mult = 1e3; s = s.slice(0, -1); }
  else if (/[mM]$/.test(s)) { mult = 1e6; s = s.slice(0, -1); }
  else if (/[bB]$/.test(s)) { mult = 1e9; s = s.slice(0, -1); }
  s = s.replace(/(%|bps|x|×)$/, "");
  const v = Number(s);
  return Number.isFinite(v) ? v * mult : null;
}

function candidates(e: Evidence): number[] {
  const out: number[] = [];
  if (typeof e.value === "number") {
    out.push(e.value, Math.abs(e.value));
    if (e.unit === "ratio" || e.unit === "score") out.push(e.value * 100);
  }
  for (const m of e.display.match(NUM_RE) ?? []) {
    const v = parseNum(m);
    if (v !== null) out.push(v, Math.abs(v));
  }
  const texts = [typeof e.value === "string" ? e.value : "", e.label, e.method ?? ""];
  for (const t of texts)
    for (const m of t.match(NUM_RE) ?? []) {
      const v = parseNum(m);
      if (v !== null) out.push(v, Math.abs(v));
    }
  return out;
}

function close(a: number, b: number, integerInProse = false) {
  if (a === b) return true;
  let tol = Math.max(Math.abs(b) * 0.03, Math.abs(b) < 1 ? Math.abs(b) * 0.05 : 0.051);
  if (integerInProse && Math.abs(b) >= 1) tol = Math.max(tol, 0.5);
  return Math.abs(a - b) <= tol;
}

/** small integers used as counts/ordinals in prose ("two timeframes", "1h", "top 10") are allowed */
const BENIGN = new Set([0, 1, 2, 3, 4, 5, 6, 7, 10, 12, 14, 15, 20, 21, 24, 30, 40, 50, 100, 200]);

export function verifyClaims(claims: Claim[], evidence: Evidence[]): { claims: VerifiedClaim[]; score: number } {
  const byId = new Map(evidence.map((e) => [e.id, e]));
  const out: VerifiedClaim[] = claims.map((c) => {
    const cited = c.evidence_ids.map((id) => byId.get(id)).filter(Boolean) as Evidence[];
    const missing = c.evidence_ids.filter((id) => !byId.has(id));
    const numbers: VerifiedClaim["numbers"] = [];
    const stripped = c.text
      .replace(/\b(1m|5m|15m|1h|4h|6h|24h|1d|7d|30d|h1|h6|h24|m5)\b/gi, "")
      .replace(/\b(RSI|EMA|SMA|ADX|ATR|MACD|MFI|CMF)\s*\(\s*\d+(?:\s*,\s*\d+)*\s*\)/gi, "$1")
      .replace(/\b(EMA|SMA)\s?\d+/gi, "$1")
      .replace(/P\s*[<>]\s*\d+\s*[<>]\s*\d+(\s*[<>]\s*\d+)?/g, "");
    for (const mm of stripped.matchAll(NUM_RE)) {
      let m = mm[0];
      const prev = stripped[(mm.index ?? 0) - 1] ?? "";
      if (/^[-−]/.test(m) && /\d/.test(prev)) m = m.slice(1); // "4-7%" is a range
      const v = parseNum(m);
      if (v === null) continue;
      const intProse = !/[.]\d/.test(m);
      const isBenign = BENIGN.has(Math.abs(v)) && !/[%$kKmMbB]/.test(m);
      let matched: string | null = null;
      for (const e of cited) if (candidates(e).some((x) => close(v, x, intProse))) { matched = e.id; break; }
      if (!matched) for (const e of evidence) if (candidates(e).some((x) => close(v, x, intProse))) { matched = e.id; break; }
      numbers.push({ raw: m.trim(), value: v, matched: matched ?? (isBenign ? "benign" : null) });
    }
    const unmatched = numbers.filter((n) => !n.matched);
    const verified = cited.length > 0 && unmatched.length === 0;
    const reason = !cited.length ? (missing.length ? `cites unknown evidence ${missing.join(", ")}` : "no evidence cited") : unmatched.length ? `unsupported number(s): ${unmatched.map((u) => u.raw).join(", ")}` : undefined;
    return { ...c, verified, numbers, reason };
  });
  const score = out.length ? out.filter((c) => c.verified).length / out.length : 0;
  return { claims: out, score };
}
