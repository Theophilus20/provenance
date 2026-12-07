/**
 * Whole app translation.
 *
 * Instead of hand wrapping hundreds of strings, a translator watches the page: every visible text
 * node, placeholder, tooltip and aria label, including text the agents write while they work, is
 * translated as it appears. Canvas text (the Situation Room, the chart crew) goes through the same
 * dictionary by patching the canvas text calls. Numbers are swapped for {0}, {1} placeholders
 * before translation and restored after, so prices and counts are never altered and one phrase
 * covers every number it is shown with.
 */
import { create } from "zustand";

export interface Lang {
  code: string;
  name: string; // native name
  popular?: boolean;
  rtl?: boolean;
}

export const LANGS: Lang[] = [
  { code: "en", name: "English", popular: true },
  { code: "ru", name: "Русский", popular: true },
  { code: "de", name: "Deutsch", popular: true },
  { code: "pl", name: "język polski", popular: true },
  { code: "es", name: "Español", popular: true },
  { code: "vi", name: "Tiếng việt", popular: true },
  { code: "fr", name: "Français", popular: true },
  { code: "pt-BR", name: "Português", popular: true },
  { code: "ar", name: "العربية", rtl: true },
  { code: "bg", name: "български" },
  { code: "cs", name: "čeština" },
  { code: "da", name: "dansk" },
  { code: "el", name: "Ελληνικά" },
  { code: "fi", name: "suomen kieli" },
  { code: "he", name: "עִבְרִית", rtl: true },
  { code: "hi", name: "हिंदी" },
  { code: "hr", name: "hrvatski" },
  { code: "hu", name: "Magyar nyelv" },
  { code: "id", name: "Bahasa Indonesia" },
  { code: "it", name: "Italiano" },
  { code: "ja", name: "日本語" },
  { code: "ko", name: "한국어" },
  { code: "lt", name: "lietuvių kalba" },
  { code: "nl", name: "Nederlands" },
  { code: "no", name: "norsk" },
  { code: "ro", name: "Limba română" },
  { code: "sk", name: "slovenský jazyk" },
  { code: "sl", name: "slovenski jezik" },
  { code: "sv", name: "Svenska" },
  { code: "th", name: "ภาษาไทย" },
  { code: "tr", name: "Türkçe" },
  { code: "uk", name: "українська мова" },
  { code: "zh", name: "简体中文" },
  { code: "zh-TW", name: "繁體中文" },
];

const LS_LANG = "pv-lang";
const LS_DICT = (l: string) => `pv-i18n-${l}`;

export const useI18n = create<{ lang: string; progress: { done: number; total: number } | null; picker: boolean; setPicker: (v: boolean) => void }>((set) => ({
  lang: localStorage.getItem(LS_LANG) || "en",
  progress: null,
  picker: false,
  setPicker: (picker) => set({ picker }),
}));

// ── dictionary ──────────────────────────────────────────────────────────
let dict = new Map<string, string>();
const queued = new Set<string>();
const sent = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

const NUM = /[−+-]?\$?\d[\d,]*(?:\.\d+)?(?:\s?[KMB](?![a-z]))?%?×?/g;
/** "52 evidence · 22 sources" becomes "{0} evidence · {1} sources" plus the numbers to put back */
function template(s: string): { key: string; nums: string[] } {
  const nums: string[] = [];
  const key = s.replace(NUM, (m) => `{${nums.push(m) - 1}}`);
  return { key, nums };
}
const fill = (t: string, nums: string[]) => t.replace(/\{(\d+)\}/g, (_, i) => nums[Number(i)] ?? "");

/** worth translating: has letters, is not a ticker, an address or a code fragment */
/** token names and symbols are proper names: never translated ("Bully" stays "Bully") */
const keepNames = new Set<string>(["provenance", "Provenance", "PROVENANCE"]);
export function keepName(...names: (string | null | undefined)[]) {
  for (const n of names) {
    if (!n) continue;
    const t = String(n).trim();
    if (t) {
      keepNames.add(t);
      keepNames.add(t.replace(/^\$/, ""));
      keepNames.add(t.toUpperCase());
    }
  }
}

function translatable(s: string): boolean {
  const t = s.trim();
  if (t.length < 2 || t.length > 600) return false;
  if (keepNames.has(t)) return false;
  if (!/\p{L}/u.test(t)) return false;
  if (/^\$?[A-Z0-9]{2,12}$/.test(t)) return false; // tickers like WIF, $BONK, USDC
  if (/^[1-9A-HJ-NP-Za-km-z]{24,}$/.test(t)) return false; // base58 addresses
  if (/^[\w.-]+…[\w.-]+$/.test(t)) return false; // shortened addresses
  if (/^(https?:|\/api\/)/.test(t)) return false;
  return true;
}

/** dictionary only: never queues (used while measuring and for text that may be shortened) */
function peek(s: string): string | null {
  const lead = s.match(/^\s*/)![0], tail = s.match(/\s*$/)![0];
  const { key, nums } = template(s.trim());
  const hit = dict.get(key);
  return hit !== undefined ? lead + fill(hit, nums) + tail : null;
}
const translatedValues = new Set<string>();

function lookup(s: string): string | null {
  const lead = s.match(/^\s*/)![0], tail = s.match(/\s*$/)![0];
  const core = s.trim();
  const { key, nums } = template(core);
  if (!/\p{L}/u.test(key.replace(/\{\d+\}/g, ""))) return null;
  const hit = dict.get(key);
  if (hit !== undefined) return lead + fill(hit, nums) + tail;
  if (!sent.has(key)) queue(key);
  return null;
}

/** Translate a string right now if it is known (used for canvas text); otherwise returns it as is. */
export function tr(s: string): string {
  if (useI18n.getState().lang === "en" || !s || !translatable(s) || translatedValues.has(s.trim())) return s;
  return lookup(s) ?? s;
}

function queue(key: string) {
  queued.add(key);
  if (!flushTimer) flushTimer = setTimeout(flush, 250);
}

let inflight = 0;
async function flush() {
  flushTimer = null;
  const lang = useI18n.getState().lang;
  if (lang === "en") return;
  while (queued.size && inflight < 6) {
    const batch = [...queued].slice(0, 60);
    batch.forEach((k) => (queued.delete(k), sent.add(k)));
    inflight++;
    const p = useI18n.getState().progress;
    useI18n.setState({ progress: { done: p?.done ?? 0, total: (p?.total ?? 0) + batch.length } });
    void fetch("/api/i18n/translate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lang, texts: batch }) })
      .then((r) => r.json())
      .then((r: { translations?: string[]; pending?: boolean }) => {
        if (useI18n.getState().lang !== lang) return;
        (r.translations ?? []).forEach((t, i) => {
          if (t && t !== batch[i]) {
            dict.set(batch[i], t);
            translatedValues.add(t);
          }
          else if (r.pending) sent.delete(batch[i]); // try again on the next sweep
          else dict.set(batch[i], batch[i]);
        });
        scheduleSave(lang);
        sweep();
      })
      .catch(() => batch.forEach((k) => sent.delete(k)))
      .finally(() => {
        inflight--;
        const pr = useI18n.getState().progress;
        if (pr) {
          const done = pr.done + batch.length;
          useI18n.setState({ progress: done >= pr.total ? null : { done, total: pr.total } });
        }
        if (queued.size) flush();
      });
  }
  if (queued.size && !flushTimer) flushTimer = setTimeout(flush, 600);
}

function scheduleSave(lang: string) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(LS_DICT(lang), JSON.stringify([...dict]));
    } catch {}
  }, 800);
}

// ── page translation ────────────────────────────────────────────────────
const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "CODE", "PRE", "TEXTAREA", "CANVAS", "SVG"]);
const SKIP_SEL = "[data-notranslate], .num, .code, .mono, .kbd, .json, .cite";
const ATTRS = ["placeholder", "title", "aria-label"] as const;
const textState = new WeakMap<Text, { orig: string; shown: string }>();
const attrState = new WeakMap<Element, Record<string, { orig: string; shown: string }>>();

function skipEl(el: Element | null): boolean {
  if (!el) return true;
  if (SKIP_TAGS.has(el.tagName)) return true;
  return !!el.closest(SKIP_SEL);
}

function doText(n: Text) {
  const st = textState.get(n);
  const cur = n.data;
  // React changed the text since we last touched it: that is the new original
  const orig = st && cur === st.shown ? st.orig : cur;
  if (!translatable(orig) || skipEl(n.parentElement)) return;
  const t = lookup(orig);
  const shown = t ?? orig;
  textState.set(n, { orig, shown });
  if (cur !== shown) n.data = shown;
}

function doAttrs(el: Element) {
  if (skipEl(el) && !(el instanceof HTMLInputElement)) return;
  let rec = attrState.get(el);
  for (const a of ATTRS) {
    const cur = el.getAttribute(a);
    if (!cur) continue;
    const prev = rec?.[a];
    const orig = prev && cur === prev.shown ? prev.orig : cur;
    if (!translatable(orig)) continue;
    const shown = lookup(orig) ?? orig;
    rec = rec ?? {};
    rec[a] = { orig, shown };
    if (cur !== shown) el.setAttribute(a, shown);
  }
  if (rec) attrState.set(el, rec);
}

function walk(root: Node) {
  if (useI18n.getState().lang === "en") return;
  if (root.nodeType === Node.TEXT_NODE) return doText(root as Text);
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  const el = root as Element;
  if (SKIP_TAGS.has(el.tagName)) return;
  doAttrs(el);
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n: Node | null = w.nextNode();
  while (n) {
    if (n.nodeType === Node.TEXT_NODE) doText(n as Text);
    else doAttrs(n as Element);
    n = w.nextNode();
  }
}

function sweep() {
  if (useI18n.getState().lang === "en") return;
  walk(document.body);
}

let observer: MutationObserver | null = null;
let pendingNodes = new Set<Node>();
let raf = 0;
function startObserver() {
  if (observer) return;
  observer = new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === "characterData") pendingNodes.add(m.target);
      else if (m.type === "attributes") pendingNodes.add(m.target);
      else m.addedNodes.forEach((n) => pendingNodes.add(n));
    }
    if (!raf)
      raf = requestAnimationFrame(() => {
        raf = 0;
        const nodes = pendingNodes;
        pendingNodes = new Set();
        nodes.forEach((n) => n.isConnected && walk(n));
      });
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRS] });
}

function restoreEnglish() {
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n: Node | null = w.nextNode();
  while (n) {
    if (n.nodeType === Node.TEXT_NODE) {
      const st = textState.get(n as Text);
      if (st && (n as Text).data === st.shown) (n as Text).data = st.orig;
    } else {
      const rec = attrState.get(n as Element);
      if (rec) for (const [a, v] of Object.entries(rec)) if ((n as Element).getAttribute(a) === v.shown) (n as Element).setAttribute(a, v.orig);
    }
    n = w.nextNode();
  }
}

// ── canvas: the Situation Room and chart crew draw text, route it through the dictionary ──
let canvasPatched = false;
function patchCanvas() {
  if (canvasPatched) return;
  canvasPatched = true;
  const P = CanvasRenderingContext2D.prototype;
  const fillText = P.fillText, strokeText = P.strokeText, measureText = P.measureText;
  const canvasTr = (raw: string, queueIt: boolean) => {
    const s = String(raw);
    if (useI18n.getState().lang === "en" || !translatable(s) || translatedValues.has(s.trim())) return s;
    // shortened labels end in an ellipsis: never queue a fragment
    if (s.endsWith("…") || !queueIt) return peek(s) ?? s;
    return lookup(s) ?? s;
  };
  P.fillText = function (text: string, x: number, y: number, maxWidth?: number) {
    const t = canvasTr(text, true);
    return maxWidth === undefined ? fillText.call(this, t, x, y) : fillText.call(this, t, x, y, maxWidth);
  };
  P.strokeText = function (text: string, x: number, y: number, maxWidth?: number) {
    const t = canvasTr(text, true);
    return maxWidth === undefined ? strokeText.call(this, t, x, y) : strokeText.call(this, t, x, y, maxWidth);
  };
  P.measureText = function (text: string) {
    return measureText.call(this, canvasTr(text, false));
  };
}

function applyDir(code: string) {
  // the layout never mirrors: for Arabic and Hebrew only the words read right to left (the browser's
  // bidi algorithm handles each line), so menus, charts and the Situation Room stay where people expect
  const l = LANGS.find((x) => x.code === code);
  document.documentElement.lang = code;
  document.documentElement.dir = "ltr";
  document.documentElement.classList.toggle("rtl-script", !!l?.rtl);
}

// ── whole dictionaries: fetched once per language, applied in one pass ─────
const prefetched = new Map<string, Promise<Record<string, string>>>();
/** start downloading a language's dictionary (the picker calls this on hover, so a click is instant) */
export function prefetchLang(code: string) {
  if (code === "en" || prefetched.has(code)) return;
  prefetched.set(
    code,
    fetch(`/api/i18n/dict?lang=${encodeURIComponent(code)}`)
      .then((r) => r.json())
      .then((r) => r.dict ?? {})
      .catch(() => {
        prefetched.delete(code);
        return {};
      }),
  );
}
async function applyDict(code: string) {
  prefetchLang(code);
  const d = await prefetched.get(code);
  prefetched.delete(code); // the next switch fetches anything translated since
  if (!d || useI18n.getState().lang !== code) return;
  for (const [k, v] of Object.entries(d)) {
    dict.set(k, v);
    translatedValues.add(v);
  }
  scheduleSave(code);
  sweep();
}

export function setLang(code: string) {
  const prev = useI18n.getState().lang;
  if (code === prev) return;
  localStorage.setItem(LS_LANG, code);
  queued.clear();
  sent.clear();
  restoreEnglish();
  try {
    dict = new Map(JSON.parse(localStorage.getItem(LS_DICT(code)) || "[]"));
  } catch {
    dict = new Map();
  }
  translatedValues.clear();
  dict.forEach((v) => translatedValues.add(v));
  useI18n.setState({ lang: code, progress: null });
  applyDir(code);
  if (code !== "en") {
    patchCanvas();
    startObserver();
    sweep();
    void applyDict(code);
  }
}

/** Call once at startup. */
export function initI18n() {
  const code = useI18n.getState().lang;
  applyDir(code);
  if (code === "en") return;
  try {
    dict = new Map(JSON.parse(localStorage.getItem(LS_DICT(code)) || "[]"));
  } catch {}
  dict.forEach((v) => translatedValues.add(v));
  void applyDict(code);
  patchCanvas();
  startObserver();
  // let React render the first screen, then translate it
  setTimeout(sweep, 50);
}
