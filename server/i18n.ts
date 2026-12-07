/**
 * UI translation service. The browser sends batches of English interface strings (numbers already
 * replaced by {0}, {1} placeholders); the Reasoning Core translates them once and every result is
 * cached in the database, so each phrase is only ever translated one time per language.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { db } from "./store/db.ts";
import { jsonComplete, llmState } from "./reasoning/openrouter.ts";

export const LANGUAGES: Record<string, string> = {
  en: "English", ru: "Russian", de: "German", pl: "Polish", es: "Spanish", vi: "Vietnamese", fr: "French", "pt-BR": "Brazilian Portuguese",
  ar: "Arabic", bg: "Bulgarian", cs: "Czech", da: "Danish", el: "Greek", fi: "Finnish", he: "Hebrew", hi: "Hindi", hr: "Croatian", hu: "Hungarian",
  id: "Indonesian", it: "Italian", ja: "Japanese", ko: "Korean", lt: "Lithuanian", nl: "Dutch", no: "Norwegian", ro: "Romanian", sk: "Slovak",
  sl: "Slovenian", sv: "Swedish", th: "Thai", tr: "Turkish", uk: "Ukrainian", zh: "Simplified Chinese", "zh-TW": "Traditional Chinese",
};

db.exec("CREATE TABLE IF NOT EXISTS i18n (lang TEXT NOT NULL, h TEXT NOT NULL, src TEXT NOT NULL, dst TEXT NOT NULL, PRIMARY KEY (lang, h))");
const getStmt = db.prepare("SELECT dst FROM i18n WHERE lang = ? AND h = ?");
const putStmt = db.prepare("INSERT OR REPLACE INTO i18n (lang, h, src, dst) VALUES (?, ?, ?, ?)");
const hash = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 20);

const SYSTEM = (language: string) => `You translate the interface of Provenance, a professional crypto research app, from English into ${language}.
Rules:
- Return exactly one translation per input string, in the same order, as {"t": [...]}.
- Keep placeholders such as {0} and {1} exactly as they are, in a natural position for ${language}.
- Never translate token tickers or symbols ($WIF, SOL, USDC, BONK), wallet or brand names (Provenance, CoinGecko, GeckoTerminal, Jupiter, Solana, Solscan, Phantom, Solflare, Backpack, Squads, OpenRouter, Raydium, PumpSwap, Meteora, Orca), addresses, or indicator abbreviations (RSI, EMA, MACD, ATR, ADX, VWAP, FDV, OHLCV, TA).
- Keep it short and natural like a polished financial product. Match the capitalisation style of the source (title case stays a heading, sentence case stays a sentence).
- Do not use long dashes. Do not add quotes, notes or explanations.`;

const Out = z.object({ t: z.array(z.string()) });
const inflight = new Map<string, Promise<string[]>>();

async function translateBatch(lang: string, texts: string[]): Promise<string[]> {
  const language = LANGUAGES[lang];
  const user = JSON.stringify({ strings: texts });
  // an optional faster model just for interface text; otherwise the configured reasoning model
  const { data } = await jsonComplete(SYSTEM(language), user, Out, "ui_translation", "low", process.env.OPENROUTER_TRANSLATE_MODEL || undefined);
  if (data.t.length !== texts.length) {
    // the model merged or split lines: fall back to halves so one bad batch never loses everything
    if (texts.length === 1) return texts;
    const mid = Math.ceil(texts.length / 2);
    return [...(await translateBatch(lang, texts.slice(0, mid))), ...(await translateBatch(lang, texts.slice(mid)))];
  }
  // a translation that dropped a placeholder would show the wrong number: keep the English then
  return data.t.map((t, i) => {
    const need = texts[i].match(/\{\d+\}/g) ?? [];
    return need.every((p) => t.includes(p)) && t.trim() ? t.replace(/\s*[—–]\s*/g, ", ") : texts[i];
  });
}

// ── fast machine translation ─────────────────────────────────────────────
// Interface text goes through a fast translation endpoint first (a whole page in about a second);
// the Reasoning Core is the fallback. Brand names, tickers and indicator names are swapped for
// placeholders before sending so they come back untouched.
const FAST_ON = process.env.I18N_FAST !== "0";
const GOOGLE_CODE: Record<string, string> = { "pt-BR": "pt", zh: "zh-CN", "zh-TW": "zh-TW", he: "iw", no: "no" };
const PROTECT = /\$[A-Za-z0-9]{2,12}\b|\b(?:Provenance|CoinGecko|GeckoTerminal|Jupiter|Solana|Solscan|Phantom|Solflare|Backpack|MetaMask|Coinbase|OKX|Trust Wallet|Squads|OpenRouter|Raydium|PumpSwap|Pump\.fun|Meteora|Orca|Blink|Blinks|WebSocket)\b|\b(?:SOL|USDC|USDT|BTC|ETH|WSOL|BONK|WIF|JUP|RSI|EMA|MACD|ATR|ADX|VWAP|FDV|OHLCV|TPS|DEX|AMM|LP|TA|SPL|MEV|KYC|DAO|API|URL)\b/g;

function protect(t: string): { text: string; saved: string[] } {
  const saved: string[] = [];
  // numbered from 50 so they never clash with the number placeholders {0}, {1}, ...
  const text = t.replace(PROTECT, (m) => `{${50 + saved.push(m) - 1}}`);
  return { text, saved };
}
const restore = (t: string, saved: string[]) => t.replace(/\{\s*(\d+)\s*\}/g, (m, n) => (Number(n) >= 50 ? saved[Number(n) - 50] ?? m : `{${n}}`));

async function fastBatch(lang: string, texts: string[]): Promise<(string | null)[]> {
  const prepared = texts.map(protect);
  const body = new URLSearchParams();
  for (const p of prepared) body.append("q", p.text);
  const code = GOOGLE_CODE[lang] ?? lang;
  const res = await fetch(`https://translate.googleapis.com/translate_a/t?client=gtx&sl=en&tl=${encodeURIComponent(code)}&format=text`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
    body,
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`translation service ${res.status}`);
  const json: any = await res.json();
  const arr: any[] = Array.isArray(json) ? json : [json];
  return texts.map((src, i) => {
    let t = arr[i];
    if (Array.isArray(t)) t = t[0];
    if (typeof t !== "string" || !t.trim()) return null;
    const out = restore(t, prepared[i].saved).replace(/\s*[\u2014\u2013]\s*/g, ", ");
    // every number placeholder must survive, or the wrong figure would show: reject the line
    const need = src.match(/\{\d+\}/g) ?? [];
    return need.every((p) => out.includes(p)) && !/\{5\d\}/.test(out) ? out : null;
  });
}

async function fastTranslate(lang: string, texts: string[]): Promise<(string | null)[]> {
  const out: (string | null)[] = [];
  const chunks: string[][] = [];
  for (let i = 0; i < texts.length; i += 80) chunks.push(texts.slice(i, i + 80));
  const results = await Promise.all(chunks.map((c) => fastBatch(lang, c).catch(() => c.map(() => null))));
  for (const r of results) out.push(...r);
  return out;
}

/** translate and store; returns translations in input order (English kept where nothing worked) */
async function translateAndStore(lang: string, missing: string[]): Promise<string[]> {
  let res: (string | null)[] = missing.map(() => null);
  if (FAST_ON) res = await fastTranslate(lang, missing).catch(() => res);
  const left = missing.filter((_, i) => res[i] === null);
  if (left.length && llmState.enabled) {
    const llm: string[] = [];
    try {
      for (let i = 0; i < left.length; i += 60) llm.push(...(await translateBatch(lang, left.slice(i, i + 60))));
    } catch {}
    let k = 0;
    res = res.map((r) => (r === null ? llm[k++] ?? null : r));
  }
  const final = missing.map((src, i) => res[i] ?? src);
  missing.forEach((src, i) => res[i] !== null && putStmt.run(lang, hash(src), src, final[i]));
  return final;
}

// ── warm every language in the background, so switching is instant ─────────
const warmQueue = new Set<string>();
let warming = false;
export function warmAll(sources: string[]) {
  if (!FAST_ON) return;
  sources.forEach((x) => warmQueue.add(x));
  if (warming) return;
  warming = true;
  void (async () => {
    try {
      while (warmQueue.size) {
        const batch = [...warmQueue].slice(0, 400);
        batch.forEach((x) => warmQueue.delete(x));
        for (const lang of Object.keys(LANGUAGES)) {
          if (lang === "en") continue;
          const missing = batch.filter((t) => !getStmt.get(lang, hash(t)));
          if (!missing.length) continue;
          await translateAndStore(lang, missing).catch(() => {});
          await new Promise((r) => setTimeout(r, 250));
        }
      }
    } finally {
      warming = false;
    }
  })();
}

/** every phrase seen so far, in any language: the catalog warmed into every other language */
export function warmCatalog() {
  const rows = db.prepare("SELECT DISTINCT src FROM i18n").all() as { src: string }[];
  if (rows.length) warmAll(rows.map((r) => r.src));
}

export function dictionary(lang: string): Record<string, string> {
  if (!LANGUAGES[lang] || lang === "en") return {};
  const rows = db.prepare("SELECT src, dst FROM i18n WHERE lang = ?").all(lang) as { src: string; dst: string }[];
  return Object.fromEntries(rows.map((r) => [r.src, r.dst]));
}

export async function translate(lang: string, texts: string[]): Promise<{ translations: string[]; pending: boolean; enabled: boolean }> {
  if (!LANGUAGES[lang] || lang === "en") return { translations: texts, pending: false, enabled: true };
  const out: (string | null)[] = texts.map((t) => (getStmt.get(lang, hash(t)) as { dst: string } | undefined)?.dst ?? null);
  const missing = [...new Set(texts.filter((_, i) => out[i] === null))];
  if (!missing.length) return { translations: out as string[], pending: false, enabled: true };
  if (!FAST_ON && !llmState.enabled) return { translations: texts.map((t, i) => out[i] ?? t), pending: false, enabled: false };
  // one request per identical batch at a time
  const key = lang + ":" + hash(missing.join("\u0001"));
  let p = inflight.get(key);
  if (!p) {
    p = translateAndStore(lang, missing).finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  try {
    const res = await p;
    // new phrases get translated into every other language too, in the background
    warmAll(missing);
    const m = new Map(missing.map((s, i) => [s, res[i]]));
    return { translations: texts.map((t, i) => out[i] ?? m.get(t) ?? t), pending: false, enabled: true };
  } catch {
    return { translations: texts.map((t, i) => out[i] ?? t), pending: true, enabled: true };
  }
}
