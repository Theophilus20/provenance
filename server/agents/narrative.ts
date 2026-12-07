import { CG } from "../coingecko/endpoints.ts";
import { derived, fromSource, type Evidence } from "../lineage.ts";
import { clamp, num, thought, type AgentReport } from "./types.ts";

export interface NarrativeDetails {
  coingeckoId: string | null;
  coin: { rank: number | null; categories: string[]; sentimentUp: number | null; watchers: number | null; athChangePct: number | null; description: string | null; links: Record<string, unknown> | null } | null;
  insights: { title: string; description: string; posted_at: string; related_coin_ids: string[] }[];
  news: { title: string; url?: string; source?: string; posted_at?: string }[];
  trending: { rank: number; isTrending: boolean; trendingCoins: string[] };
  market: { mcapChg24h: number | null; btcDom: number | null; solChg24h: number | null; btcChg24h: number | null; fearGreed: { value: number | null; label: string | null } };
  category: { name: string; chg24h: number | null } | null;
  relative: { vsSolPct: number | null; vsCategoryPct: number | null };
}

export async function narrative(opts: { mint: string; symbol: string; name?: string; coingeckoId: string | null; tokenChg24h: number | null }): Promise<Omit<AgentReport<NarrativeDetails>, "agent" | "ms" | "ok">> {
  const evidence: Evidence[] = [];
  const gaps: string[] = [];
  let coingeckoId = opts.coingeckoId;

  if (!coingeckoId) {
    const byContract = await CG.coinByContract(opts.mint);
    if (byContract.ok) coingeckoId = byContract.data?.id ?? null;
  }
  const [glob, prices, trend, cats, fg, ins, nws, coin] = await Promise.all([
    CG.global(),
    CG.simplePrice(["solana", "bitcoin"]),
    CG.trending(),
    CG.categories(),
    CG.fearGreed(7),
    CG.insights(coingeckoId ? { coin_id: coingeckoId } : {}),
    CG.news({}),
    coingeckoId ? CG.coin(coingeckoId) : Promise.resolve(null),
  ]);

  const d: NarrativeDetails = {
    coingeckoId,
    coin: null,
    insights: [],
    news: [],
    trending: { rank: 0, isTrending: false, trendingCoins: [] },
    market: { mcapChg24h: null, btcDom: null, solChg24h: null, btcChg24h: null, fearGreed: { value: null, label: null } },
    category: null,
    relative: { vsSolPct: null, vsCategoryPct: null },
  };

  if (glob.ok && glob.source) {
    evidence.push(fromSource(glob.source, glob.data, "data.market_cap_change_percentage_24h_usd", "global_mcap_chg", "Total crypto mcap 24h", "pct"));
    evidence.push(fromSource(glob.source, glob.data, "data.market_cap_percentage.btc", "btc_dominance", "BTC dominance", "pct"));
    d.market.mcapChg24h = num(glob.data?.data?.market_cap_change_percentage_24h_usd);
    d.market.btcDom = num(glob.data?.data?.market_cap_percentage?.btc);
  } else gaps.push(`global: ${glob.error}`);
  if (prices.ok && prices.source) {
    evidence.push(fromSource(prices.source, prices.data, "solana.usd", "sol_price", "SOL price", "price"));
    evidence.push(fromSource(prices.source, prices.data, "solana.usd_24h_change", "sol_chg_24h", "SOL 24h change", "pct"));
    evidence.push(fromSource(prices.source, prices.data, "bitcoin.usd_24h_change", "btc_chg_24h", "BTC 24h change", "pct"));
    d.market.solChg24h = num(prices.data?.solana?.usd_24h_change);
    d.market.btcChg24h = num(prices.data?.bitcoin?.usd_24h_change);
  } else gaps.push(`simple price: ${prices.error}`);
  if (fg.ok && fg.source) {
    const list: any[] = fg.data?.data ?? fg.data?.fear_and_greed ?? (Array.isArray(fg.data) ? fg.data : []);
    const lastPt = list.at?.(-1) ?? list[0];
    if (lastPt) {
      d.market.fearGreed = { value: num(lastPt.value ?? lastPt[1]), label: lastPt.value_classification ?? lastPt.classification ?? null };
      evidence.push(derived("fear_greed", "Fear & Greed index", d.market.fearGreed.value, "score", `latest point of /global/fear_and_greed_chart${d.market.fearGreed.label ? ` (${d.market.fearGreed.label})` : ""}`, fg.source.id));
    }
  } else gaps.push(`fear & greed: ${fg.error}`);

  if (trend.ok && trend.source) {
    const coins: any[] = trend.data?.coins ?? [];
    d.trending.trendingCoins = coins.map((c) => c.item?.symbol).filter(Boolean);
    const idx = coins.findIndex((c) => (coingeckoId && c.item?.id === coingeckoId) || c.item?.symbol?.toLowerCase() === opts.symbol.toLowerCase());
    d.trending.isTrending = idx >= 0;
    d.trending.rank = idx + 1;
    evidence.push(derived("cg_trending", "On CoinGecko trending list", d.trending.isTrending ? `yes (#${idx + 1})` : "no", "text", `match by id/symbol in /search/trending coins (${coins.length} entries)`, trend.source.id));
  } else gaps.push(`trending: ${trend.error}`);

  if (coin && coin.ok && coin.source) {
    const c = coin.data;
    d.coin = {
      rank: num(c.market_cap_rank),
      categories: c.categories ?? [],
      sentimentUp: num(c.sentiment_votes_up_percentage),
      watchers: num(c.watchlist_portfolio_users),
      athChangePct: num(c.market_data?.ath_change_percentage?.usd),
      description: (c.description?.en ?? "").replace(/<[^>]+>/g, "").slice(0, 600) || null,
      links: c.links ?? null,
    };
    evidence.push(fromSource(coin.source, coin.data, "market_cap_rank", "mcap_rank", "CoinGecko market-cap rank", "count"));
    evidence.push(fromSource(coin.source, coin.data, "sentiment_votes_up_percentage", "sentiment_up", "CoinGecko sentiment (up votes)", "pct"));
    evidence.push(fromSource(coin.source, coin.data, "watchlist_portfolio_users", "watchers", "Watchlist / portfolio users", "count"));
    evidence.push(fromSource(coin.source, coin.data, "market_data.ath_change_percentage.usd", "ath_drawdown", "Distance from ATH", "pct"));
    if (cats.ok && cats.source && d.coin.categories.length) {
      const all: any[] = cats.data ?? [];
      const match = all.find((k) => d.coin!.categories.includes(k.name) && k.name !== "Solana Ecosystem") ?? all.find((k) => d.coin!.categories.includes(k.name));
      if (match) {
        d.category = { name: match.name, chg24h: num(match.market_cap_change_24h) };
        const idx = all.indexOf(match);
        evidence.push(fromSource(cats.source, cats.data, `[${idx}].market_cap_change_24h`, "category_chg_24h", `Category "${match.name}" mcap 24h`, "pct"));
      }
    }
  } else if (coingeckoId) gaps.push(`coin data: ${coin?.error}`);
  else gaps.push("not listed on CoinGecko yet, so narrative uses onchain and market context only");

  if (ins.ok && ins.source) {
    const arr: any[] = Array.isArray(ins.data) ? ins.data : ins.data?.data ?? [];
    d.insights = arr.slice(0, 6).map((x) => ({ title: x.title, description: x.description, posted_at: x.posted_at, related_coin_ids: x.related_coin_ids ?? [] }));
    if (d.insights.length) {
      evidence.push(fromSource(ins.source, ins.data, Array.isArray(ins.data) ? "[0].title" : "data[0].title", "insight_latest", coingeckoId ? "Latest AI coin insight" : "Latest market insight", "text"));
      thought("narrative", `${d.insights.length} AI insights${coingeckoId ? ` for ${coingeckoId}` : ""}: "${d.insights[0].title}"`);
    }
  } else gaps.push(`insights: ${ins.error}`);
  if (nws.ok && nws.source) {
    const arr: any[] = Array.isArray(nws.data) ? nws.data : nws.data?.data ?? [];
    const needle = [opts.symbol, opts.name, coingeckoId].filter(Boolean).map((s) => String(s).toLowerCase());
    const rel = arr.filter((n) => needle.some((k) => k.length > 2 && `${n.title} ${n.description ?? ""}`.toLowerCase().includes(k)));
    d.news = (rel.length ? rel : arr).slice(0, 6).map((n) => ({ title: n.title, url: n.url, source: n.news_site ?? n.author ?? n.source, posted_at: n.posted_at ?? n.updated_at ?? n.created_at }));
    if (rel.length) evidence.push(derived("news_mentions", "News items mentioning token", rel.length, "count", `title/description match on ${needle.join(", ")} across ${arr.length} latest /news items`, nws.source.id));
  } else gaps.push(`news: ${nws.error}`);

  if (opts.tokenChg24h !== null && d.market.solChg24h !== null) {
    d.relative.vsSolPct = opts.tokenChg24h - d.market.solChg24h;
    evidence.push(derived("rs_vs_sol", "Relative strength vs SOL (24h)", d.relative.vsSolPct, "pct", "token 24h change − SOL 24h change", prices.source!.id));
  }
  if (opts.tokenChg24h !== null && d.category?.chg24h !== null && d.category) {
    d.relative.vsCategoryPct = opts.tokenChg24h - d.category.chg24h!;
    evidence.push(derived("rs_vs_category", `Relative strength vs ${d.category.name} (24h)`, d.relative.vsCategoryPct, "pct", "token 24h change − category mcap 24h change", cats.source!.id));
  }

  const nParts: number[] = [];
  if (d.trending.isTrending) nParts.push(0.6);
  if (d.coin?.sentimentUp !== null && d.coin?.sentimentUp !== undefined) nParts.push(clamp((d.coin.sentimentUp - 60) / 30));
  if (d.category?.chg24h !== null && d.category?.chg24h !== undefined) nParts.push(clamp(d.category.chg24h / 10));
  if (d.market.fearGreed.value !== null) nParts.push(clamp((d.market.fearGreed.value - 50) / 50) * 0.5);
  if (d.market.mcapChg24h !== null) nParts.push(clamp(d.market.mcapChg24h / 5) * 0.5);
  const narrativeScore = nParts.length ? clamp(nParts.reduce((a, b) => a + b, 0) / nParts.length) : null;
  const rParts: number[] = [];
  if (d.relative.vsSolPct !== null) rParts.push(clamp(d.relative.vsSolPct / 20));
  if (d.relative.vsCategoryPct !== null) rParts.push(clamp(d.relative.vsCategoryPct / 20));
  const relative = rParts.length ? clamp(rParts.reduce((a, b) => a + b, 0) / rParts.length) : null;

  const summary = `${coingeckoId ? `listed on CoinGecko` : "not listed on CoinGecko yet"} · ${d.trending.isTrending ? `trending #${d.trending.rank}` : "not trending"} · SOL 24h ${d.market.solChg24h?.toFixed(1) ?? "n/a"}% · market mood ${d.market.fearGreed.value ?? "n/a"}/100 · ${d.insights.length} insights · vs SOL ${d.relative.vsSolPct !== null ? (d.relative.vsSolPct >= 0 ? "+" : "") + d.relative.vsSolPct.toFixed(1) + "%" : "n/a"}`;
  return { summary, evidence, scores: { narrative: narrativeScore, relative }, flags: [], gaps, details: d };
}
