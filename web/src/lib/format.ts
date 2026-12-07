export const usd = (n: number | null | undefined, d = 2) => {
  if (n === null || n === undefined || !Number.isFinite(n)) return "n/a";
  const a = Math.abs(n);
  const s = n < 0 ? "−" : "";
  if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `${s}$${(a / 1e3).toFixed(1)}K`;
  return `${s}$${a.toLocaleString("en-US", { maximumFractionDigits: d })}`;
};

export const price = (n: number | null | undefined) => {
  if (n === null || n === undefined || !Number.isFinite(n)) return "n/a";
  if (n === 0) return "$0";
  if (n >= 1000) return `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (n >= 1) return `$${n.toFixed(4)}`;
  const digits = Math.min(12, Math.max(4, Math.ceil(-Math.log10(n)) + 3));
  return `$${n.toFixed(digits)}`;
};

export const pct = (n: number | null | undefined, d = 2, sign = true) => {
  if (n === null || n === undefined || !Number.isFinite(n)) return "n/a";
  return `${sign && n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(d)}%`;
};

export const signed = (n: number | null | undefined, d = 2) => {
  if (n === null || n === undefined || !Number.isFinite(n)) return "n/a";
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(d)}`;
};

export const short = (a?: string | null, n = 4) => (a ? `${a.slice(0, n)}…${a.slice(-n)}` : "n/a");
export const tone = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) || n === 0 ? "" : n > 0 ? "up" : "down");

export const ago = (ts: number) => {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return `${s.toFixed(0)}s ago`;
  if (s < 3600) return `${(s / 60).toFixed(0)}m ago`;
  if (s < 86400) return `${(s / 3600).toFixed(1)}h ago`;
  return `${(s / 86400).toFixed(1)}d ago`;
};

export const clock = (ts: number) => new Date(ts).toLocaleTimeString("en-GB", { hour12: false });

export const AGENTS = ["scout", "chartist", "sentinel", "flow", "narrative", "arbiter", "executor", "auditor"] as const;
export type AgentId = (typeof AGENTS)[number];

export const AGENT_META: Record<AgentId, { color: string; role: string; label: string }> = {
  scout: { color: "#6aa8ff", role: "Discovery · trending, new and hot pools", label: "Scout" },
  chartist: { color: "#a28bff", role: "Chart reading · 6 timeframes, structure, patterns", label: "Chartist" },
  sentinel: { color: "#f2636f", role: "Security · authorities, Token-2022, holders", label: "Sentinel" },
  flow: { color: "#46d69a", role: "Order flow · tape, whales, smart money", label: "Flow" },
  narrative: { color: "#f59ad3", role: "Narrative · AI insights, news, categories", label: "Narrative" },
  arbiter: { color: "#f2b544", role: "Fusion · learned weights, thesis, grounding", label: "Arbiter" },
  executor: { color: "#5fd4e8", role: "Execution · Jupiter depth, Blinks, Squads", label: "Executor" },
  auditor: { color: "#c8d0dc", role: "Self evaluation · scores outcomes, updates weights", label: "Auditor" },
};

export const PROVIDER_META: Record<string, { color: string; label: string; sub: string }> = {
  coingecko: { color: "#8dc63f", label: "CoinGecko", sub: "market data" },
  geckoterminal: { color: "#8dc63f", label: "CoinGecko", sub: "onchain data" },
  "coingecko-ws": { color: "#b8e986", label: "Live Market Feed", sub: "live updates" },
  "solana-rpc": { color: "#9b7bff", label: "Solana", sub: "onchain" },
  jupiter: { color: "#5fd4e8", label: "Jupiter", sub: "trade routing" },
  openrouter: { color: "#f2b544", label: "Reasoning Core", sub: "AI reasoning" },
};

/** Turn a data request into a plain-English action for people (paths stay in the lineage drawer). */
export function describeCall(endpoint = "", provider = "", url = ""): string {
  const e = endpoint.toLowerCase();
  if (e.includes("ohlcv") && url) {
    const m = url.match(/ohlcv\/(minute|hour|day)\b[^#]*?aggregate=(\d+)/i) ?? url.match(/ohlcv\/(minute|hour|day)\b/i);
    if (m) {
      const n = Number(m[2] ?? 1);
      const unit = m[1].toLowerCase();
      if (unit === "day") return "reading daily candles";
      return `reading ${n} ${unit} candles`;
    }
  }
  if (provider === "solana-rpc") {
    if (e.includes("getaccountinfo")) return "inspecting the token onchain";
    if (e.includes("largest")) return "checking the largest holders onchain";
    if (e.includes("signatures")) return "reading recent onchain activity";
    if (e.includes("balance") || e.includes("tokenaccounts")) return "reading wallet balances";
    return "checking the Solana network";
  }
  if (provider === "jupiter") return e.includes("swap-instructions") || e.includes("execute") ? "preparing the trade" : "testing real trade prices";
  if (provider === "openrouter" || provider === "anthropic") return e.includes("structured") ? "writing the research memo" : "thinking it through";
  if (provider === "coingecko-ws") return e.includes("trades") ? "streaming live trades" : e.includes("candles") ? "streaming live candles" : e.includes("price") ? "streaming the live price" : "streaming live pool stats";
  if (e.includes("ohlcv")) return "reading price candles";
  if (e.includes("top_holders")) return "checking top holders";
  if (e.includes("holders_chart")) return "tracking holder growth";
  if (e.includes("top_traders")) return "checking smart money";
  if (e.includes("liquidity_events")) return "checking liquidity moves";
  if (e.includes("trades")) return "reading recent trades";
  if (e.includes("/info")) return "checking token safety";
  if (e.includes("megafilter") || e.includes("trending_pools") || e.includes("new_pools") || e.includes("trending_search")) return "scanning new and trending pools";
  if (e.includes("search/trending")) return "checking what is trending";
  if (e.includes("search")) return "finding the token";
  if (e.includes("insights")) return "reading AI insights";
  if (e.includes("news")) return "reading the news";
  if (e.includes("categories")) return "comparing categories";
  if (e.includes("fear_and_greed")) return "checking market sentiment";
  if (e.includes("global")) return "checking the wider market";
  if (e.includes("price")) return "checking the live price";
  if (e.includes("wallets")) return "reading wallet holdings";
  if (e.includes("/coins/")) return "reading the coin profile";
  if (e.includes("/tokens/")) return "reading token data";
  if (e.includes("/pools")) return "reading pool data";
  return "gathering data";
}

/** Same as describeCall, sentence case, for headings and list rows. */
export const describeCallTitle = (endpoint = "", provider = "", url = "") => {
  const s = describeCall(endpoint, provider, url);
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** Evidence "method" notes are written for auditors; only show the ones that read as plain language. */
export const plainMethod = (m?: string | null) => (m && !/\/[a-z_]{3,}|\b(json|endpoint|rpc|api|path|id\/symbol)\b/i.test(m) ? m : null);

const GAP_SUBJECT: [RegExp, string][] = [
  [/^ohlcv (\w+)/i, "$1 price candles"],
  [/^reference price/i, "CoinGecko reference price"],
  [/^top traders/i, "Smart money traders"],
  [/^trades/i, "Recent trades"],
  [/^global/i, "Wider market stats"],
  [/^simple price/i, "SOL and BTC prices"],
  [/^fear & greed/i, "Market sentiment index"],
  [/^trending/i, "CoinGecko trending list"],
  [/^coin data/i, "Coin profile"],
  [/^insights/i, "AI insights"],
  [/^news/i, "News"],
  [/^token info/i, "Token safety info"],
  [/^onchain mint/i, "Onchain token check"],
  [/^top holders/i, "Top holders"],
  [/^holders chart/i, "Holder growth"],
  [/^liquidity events/i, "Liquidity moves"],
];

/** Why something was missing, in words a person would use. */
export function friendlyReason(err = ""): string {
  const e = err.toLowerCase();
  if (/only (\d+) candles?/.test(e)) return `the token is too new, only ${e.match(/only (\d+)/)![1]} candles so far`;
  if (/429|busy|rate|too many/.test(e)) return "the data source was busy, it will be back on the next run";
  if (/timeout|timed out|abort/.test(e)) return "the data source took too long to answer";
  if (/404|not found|no data|no route/.test(e)) return "there is no data for this token yet";
  if (/could not resolve/.test(e)) return "no matching Solana token was found";
  return "not available right now";
}

/** Turn an internal "subject: error" gap note into a sentence for people. */
export function friendlyGap(g: string): string {
  if (!g.includes(":")) return g.charAt(0).toUpperCase() + g.slice(1);
  const i = g.indexOf(":");
  const head = g.slice(0, i).trim();
  const rest = g.slice(i + 1).trim();
  const hit = GAP_SUBJECT.find(([re]) => re.test(head));
  const subject = hit ? head.replace(hit[0], hit[1]).replace(/^\w/, (c) => c.toUpperCase()) : head.charAt(0).toUpperCase() + head.slice(1);
  return `${subject}: ${friendlyReason(rest)}`;
}

/** Feed names from older runs used internal labels. */
export const friendlyFeed = (f: string) => f.replace(/^megafilter:\s*/i, "");

/** Error toasts: keep human messages, translate technical ones. */
export function friendlyError(msg = ""): string {
  const gap = msg.match(/price gap (-?\d+) bps exceeds (\d+) bps/i);
  if (gap) return `The live trade price is ${(Math.abs(+gap[1]) / 100).toFixed(1)}% away from CoinGecko's price, above your ${(+gap[2] / 100).toFixed(1)}% limit, so the trade was stopped.`;
  if (/could not resolve/i.test(msg)) return "No matching Solana token was found. Try the symbol, name or contract address.";
  if (/^HTTP 5\d\d|fetch failed|failed to fetch|network/i.test(msg)) return "Provenance could not reach its server. Check your connection and try again.";
  if (/^HTTP 4\d\d/i.test(msg)) return "That request could not be completed.";
  if (/429|rate limit|busy/i.test(msg)) return "The data source is busy, try again in a moment.";
  if (/timeout|timed out|abort/i.test(msg)) return "That took too long. Try again in a moment.";
  if (/no route/i.test(msg)) return "Jupiter found no trade route for this token right now.";
  if (/[{}[\]]|\/api\/|\bbps\b|\bundefined\b|\bnull\b/.test(msg)) return "Something went wrong. Try again in a moment.";
  return msg;
}

/** Risk flag codes in words people use. */
export const RISK_LABEL: Record<string, string> = {
  WHALE_WALLET: "one wallet holds too much of the supply",
  CONCENTRATION: "the supply sits in a few wallets",
  BUNDLED_WALLETS: "many wallets hold matching balances",
  FEW_SELLERS: "almost nobody is selling",
  THIN_LIQUIDITY: "too little liquidity",
  DRAINED: "the pool is nearly empty",
  NO_SELL_ROUTE: "there is no way to sell it back",
  SELL_TRAP: "selling back loses too much",
  SELL_COST: "selling back is expensive",
  PRICE_GAP: "the trade price is far from CoinGecko's price",
  NO_ROUTE: "there is no trade route",
  MINT_AUTHORITY: "new tokens can still be created",
  FREEZE_AUTHORITY: "holders can be frozen",
  HONEYPOT: "it is flagged as a honeypot",
  PERMANENT_DELEGATE: "someone can move any holder's tokens",
  DEFAULT_FROZEN: "new holders start frozen",
  PAUSED: "transfers are paused",
  TRANSFER_HOOK: "a program runs on every transfer",
  TRANSFER_FEE: "every transfer is taxed",
  LOW_GT_SCORE: "a low trust score",
  DEV_HOLDING: "the developer holds a large share",
  BONDING_CURVE: "it is still on a launchpad curve",
  XCHECK_MINT: "sources disagree on minting",
  XCHECK_FREEZE: "sources disagree on freezing",
};
const FAMILY_LABEL: Record<string, string> = { relative: "relative strength", flow: "order flow" };
const famWords = (list: string) => list.replace(/\b([a-z]+) ([+−-]\d)/g, (_, f, n) => `${FAMILY_LABEL[f] ?? f} ${n}`);

/** Turn a verdict reason (also older saved ones written in codes) into a plain sentence. */
export function plainReason(r: string): string {
  let m: RegExpMatchArray | null;
  if ((m = r.match(/^fail closed: (.+)$/i))) return `Rejected because ${m[1].split(/,\s*/).map((c) => RISK_LABEL[c.trim()] ?? c.trim().toLowerCase().replace(/_/g, " ")).join(", ")}.`;
  if ((m = r.match(/^only (\d+)% of signal weight has data$/i))) return `Only ${m[1]}% of the checks had data.`;
  if ((m = r.match(/^families disagree \((\d+)% weight aligned\)$/i))) return `The agents disagree: only ${m[1]}% of the evidence points the same way.`;
  if ((m = r.match(/^bullish but confidence (\d+)% < (\d+)% bar$/i))) return `Leans bullish, but confidence of ${m[1]}% is below the ${m[2]}% needed.`;
  if ((m = r.match(/^drivers: (.+)$/i))) return `Biggest factors: ${famWords(m[1])}.`;
  if ((m = r.match(/^not proven safe yet: (.+)$/i))) return `Not proven safe yet: ${m[1]}.`;
  return r;
}
