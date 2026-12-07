import { cg } from "./client.ts";

/**
 * Typed surface over the CoinGecko + GeckoTerminal API.
 * minPlan marks endpoints that are Analyst-exclusive; on lower plans the call is
 * short-circuited and reported as "unavailable on plan", never back-filled.
 */
const N = "solana";
type Q = Record<string, string | number | boolean | undefined>;

export const CG = {
  // ── utility ────────────────────────────────────────────────────────────
  ping: () => cg("/ping", {}, {}, { ttl: 30 }),
  key: () => cg("/key", {}, {}, { ttl: 60, minPlan: "basic" }),
  exchangeRates: () => cg("/exchange_rates", {}, {}, { ttl: 300 }),

  // ── core: price / coins ───────────────────────────────────────────────
  simplePrice: (ids: string[], extra: Q = {}) =>
    cg("/simple/price", {}, { ids: ids.join(","), vs_currencies: "usd", include_market_cap: true, include_24hr_vol: true, include_24hr_change: true, include_last_updated_at: true, precision: "full", ...extra }, { ttl: 20 }),
  tokenPrice: (addresses: string[]) =>
    cg("/simple/token_price/{id}", { id: N }, { contract_addresses: addresses.join(","), vs_currencies: "usd", include_market_cap: true, include_24hr_vol: true, include_24hr_change: true, include_last_updated_at: true }, { ttl: 20 }),
  coin: (id: string) =>
    cg("/coins/{id}", { id }, { localization: false, tickers: false, community_data: true, developer_data: true, sparkline: false }, { ttl: 120 }),
  coinByContract: (address: string) => cg("/coins/{id}/contract/{contract_address}", { id: N, contract_address: address }, {}, { ttl: 120 }),
  coinTickers: (id: string) => cg("/coins/{id}/tickers", { id }, { include_exchange_logo: false, depth: true, order: "volume_desc" }, { ttl: 120 }),
  marketChart: (id: string, days: string | number) => cg("/coins/{id}/market_chart", { id }, { vs_currency: "usd", days }, { ttl: 120 }),
  coinOhlc: (id: string, days: string | number) => cg("/coins/{id}/ohlc", { id }, { vs_currency: "usd", days }, { ttl: 120 }),
  coinOhlcRange: (id: string, from: number, to: number, interval: "daily" | "hourly") =>
    cg("/coins/{id}/ohlc/range", { id }, { vs_currency: "usd", from, to, interval }, { ttl: 300, minPlan: "analyst" }),
  coinHistory: (id: string, date: string) => cg("/coins/{id}/history", { id }, { date, localization: false }, { ttl: 3600 }),
  contractMarketChart: (address: string, days: number) =>
    cg("/coins/{id}/contract/{contract_address}/market_chart", { id: N, contract_address: address }, { vs_currency: "usd", days }, { ttl: 300 }),
  supplyBreakdown: (id: string) => cg("/coins/{id}/supply_breakdown", { id }, {}, { ttl: 3600, minPlan: "analyst" }),
  markets: (q: Q = {}) =>
    cg("/coins/markets", {}, { vs_currency: "usd", order: "market_cap_desc", per_page: 100, page: 1, price_change_percentage: "1h,24h,7d,30d", ...q }, { ttl: 90 }),
  topGainersLosers: (duration = "24h") =>
    cg("/coins/top_gainers_losers", {}, { vs_currency: "usd", duration, top_coins: 1000 }, { ttl: 120, minPlan: "analyst" }),
  newCoins: () => cg("/coins/list/new", {}, {}, { ttl: 300, minPlan: "analyst" }),
  coinsMegafilter: (q: Q) => cg("/coins/megafilter", {}, q, { ttl: 120, minPlan: "analyst" }),
  search: (query: string) => cg("/search", {}, { query }, { ttl: 300 }),
  trending: () => cg("/search/trending", {}, {}, { ttl: 120 }),
  categoriesList: () => cg("/coins/categories/list", {}, {}, { ttl: 3600 }),
  categories: () => cg("/coins/categories", {}, { order: "market_cap_change_24h_desc" }, { ttl: 300 }),
  assetPlatforms: () => cg("/asset_platforms", {}, {}, { ttl: 86400 }),

  // ── global / sentiment / news ─────────────────────────────────────────
  global: () => cg("/global", {}, {}, { ttl: 120 }),
  globalDefi: () => cg("/global/decentralized_finance_defi", {}, {}, { ttl: 300 }),
  globalMcapChart: (days = 30) => cg("/global/market_cap_chart", {}, { days, vs_currency: "usd" }, { ttl: 900, minPlan: "analyst" }),
  fearGreed: (days = 30) => cg("/global/fear_and_greed_chart", {}, { days }, { ttl: 900, minPlan: "analyst" }),
  insights: (q: Q = {}) => cg("/insights", {}, { per_page: 20, ...q }, { ttl: 300, minPlan: "analyst" }),
  news: (q: Q = {}) => cg("/news", {}, { per_page: 20, ...q }, { ttl: 300, minPlan: "analyst" }),

  // ── derivatives / exchanges / treasury / nft / rwa (cross-asset context) ─
  derivatives: () => cg("/derivatives", {}, { include_tickers: "unexpired" }, { ttl: 300 }),
  derivativesUnderlyings: () => cg("/derivatives/underlyings", {}, {}, { ttl: 300, minPlan: "analyst" }),
  exchange: (id: string) => cg("/exchanges/{id}", { id }, {}, { ttl: 600 }),
  publicTreasury: (coinId: string) => cg("/{entity}/public_treasury/{coin_id}", { entity: "companies", coin_id: coinId }, {}, { ttl: 3600 }),
  nftsMarkets: () => cg("/nfts/markets", {}, { asset_platform_id: N, order: "h24_volume_usd_desc", per_page: 20 }, { ttl: 600, minPlan: "analyst" }),
  rwaMarkets: () => cg("/rwas/markets", {}, { vs_currency: "usd", per_page: 50 }, { ttl: 600 }),

  // ── onchain: discovery ────────────────────────────────────────────────
  networks: () => cg("/onchain/networks", {}, {}, { ttl: 86400 }),
  dexes: () => cg("/onchain/networks/{network}/dexes", { network: N }, {}, { ttl: 86400 }),
  trendingPools: (duration = "1h") =>
    cg("/onchain/networks/{network}/trending_pools", { network: N }, { include: "base_token,quote_token,dex", duration }, { ttl: 60 }),
  newPools: () => cg("/onchain/networks/{network}/new_pools", { network: N }, { include: "base_token,quote_token,dex" }, { ttl: 45 }),
  topPools: (sort = "h24_volume_usd_desc") =>
    cg("/onchain/networks/{network}/pools", { network: N }, { include: "base_token,quote_token,dex", sort }, { ttl: 60 }),
  dexPools: (dex: string) => cg("/onchain/networks/{network}/dexes/{dex}/pools", { network: N, dex }, { include: "base_token,quote_token" }, { ttl: 60 }),
  megafilter: (q: Q) =>
    cg("/onchain/pools/megafilter", {}, { networks: N, include: "base_token,quote_token,dex", ...q }, { ttl: 45, minPlan: "analyst" }),
  trendingSearch: () => cg("/onchain/pools/trending_search", {}, { include: "base_token,quote_token,network" }, { ttl: 120, minPlan: "analyst" }),
  searchPools: (query: string) => cg("/onchain/search/pools", {}, { query, network: N, include: "base_token,quote_token,dex" }, { ttl: 120 }),
  onchainCategories: () => cg("/onchain/categories", {}, {}, { ttl: 3600, minPlan: "analyst" }),
  categoryPools: (categoryId: string) =>
    cg("/onchain/categories/{category_id}/pools", { category_id: categoryId }, { networks: N, include: "base_token", sort: "h24_volume_usd_desc" }, { ttl: 120, minPlan: "analyst" }),
  recentlyUpdatedTokens: () => cg("/onchain/tokens/info_recently_updated", {}, { network: N, include: "network" }, { ttl: 120 }),

  // ── onchain: pools / tokens ───────────────────────────────────────────
  pool: (address: string) =>
    cg("/onchain/networks/{network}/pools/{address}", { network: N, address }, { include: "base_token,quote_token,dex", include_volume_breakdown: true }, { ttl: 20 }),
  poolsMulti: (addresses: string[]) =>
    cg("/onchain/networks/{network}/pools/multi/{addresses}", { network: N, addresses: addresses.join(",") }, { include: "base_token,quote_token,dex" }, { ttl: 20 }),
  poolInfo: (pool: string) => cg("/onchain/networks/{network}/pools/{pool_address}/info", { network: N, pool_address: pool }, {}, { ttl: 600 }),
  token: (address: string) =>
    cg("/onchain/networks/{network}/tokens/{address}", { network: N, address }, { include: "top_pools" }, { ttl: 20 }),
  tokensMulti: (addresses: string[]) =>
    cg("/onchain/networks/{network}/tokens/multi/{addresses}", { network: N, addresses: addresses.join(",") }, {}, { ttl: 20 }),
  tokenInfo: (address: string) => cg("/onchain/networks/{network}/tokens/{address}/info", { network: N, address }, {}, { ttl: 300 }),
  tokenPools: (address: string) =>
    cg("/onchain/networks/{network}/tokens/{token_address}/pools", { network: N, token_address: address }, { include: "base_token,quote_token,dex", sort: "h24_volume_usd_liquidity_desc" }, { ttl: 60 }),
  onchainTokenPrice: (addresses: string[]) =>
    cg("/onchain/simple/networks/{network}/token_price/{addresses}", { network: N, addresses: addresses.join(",") }, { include_market_cap: true, include_24hr_vol: true, include_24hr_price_change: true, include_total_reserve_in_usd: true }, { ttl: 10 }),

  // ── onchain: charts / trades / flow ───────────────────────────────────
  poolOhlcv: (pool: string, timeframe: "day" | "hour" | "minute" | "second", aggregate = 1, q: Q = {}) =>
    cg("/onchain/networks/{network}/pools/{pool_address}/ohlcv/{timeframe}", { network: N, pool_address: pool, timeframe }, { aggregate, limit: 1000, currency: "usd", token: "base", ...q }, { ttl: timeframe === "day" ? 600 : timeframe === "hour" ? 120 : 20 }),
  tokenOhlcv: (token: string, timeframe: "day" | "hour" | "minute", aggregate = 1, q: Q = {}) =>
    cg("/onchain/networks/{network}/tokens/{token_address}/ohlcv/{timeframe}", { network: N, token_address: token, timeframe }, { aggregate, limit: 1000, currency: "usd", ...q }, { ttl: 60, minPlan: "analyst" }),
  poolTrades: (pool: string, minUsd = 0) =>
    cg("/onchain/networks/{network}/pools/{pool_address}/trades", { network: N, pool_address: pool }, { trade_volume_in_usd_greater_than: minUsd || undefined }, { ttl: 15 }),
  tokenTrades: (token: string, minUsd = 0) =>
    cg("/onchain/networks/{network}/tokens/{token_address}/trades", { network: N, token_address: token }, { trade_volume_in_usd_greater_than: minUsd || undefined }, { ttl: 15, minPlan: "analyst" }),
  liquidityEvents: (pool: string) =>
    cg("/onchain/networks/{network}/pools/{pool_address}/liquidity_events", { network: N, pool_address: pool }, {}, { ttl: 60, minPlan: "analyst" }),
  topTraders: (token: string) =>
    cg("/onchain/networks/{network}/tokens/{token_address}/top_traders", { network: N, token_address: token }, { traders: 50, sort: "realized_pnl_usd_desc" }, { ttl: 300, minPlan: "analyst" }),
  topHolders: (token: string) =>
    cg("/onchain/networks/{network}/tokens/{address}/top_holders", { network: N, address: token }, { holders: 40, include_pnl_details: true }, { ttl: 300, minPlan: "analyst" }),
  holdersChart: (token: string, days = "30") =>
    cg("/onchain/networks/{network}/tokens/{token_address}/holders_chart", { network: N, token_address: token }, { days }, { ttl: 900, minPlan: "analyst" }),

  // ── onchain: wallets (treasury) ───────────────────────────────────────
  walletBalances: (address: string) => cg("/onchain/wallets/{address}/balances", { address }, { networks: N }, { ttl: 60, minPlan: "analyst" }),
  walletPnl: (address: string) => cg("/onchain/wallets/{address}/pnl", { address }, { networks: N }, { ttl: 300, minPlan: "analyst" }),
  walletTrades: (address: string) => cg("/onchain/networks/{network}/wallets/{address}/trades", { network: N, address }, {}, { ttl: 60, minPlan: "analyst" }),
  walletTransfers: (address: string) => cg("/onchain/networks/{network}/wallets/{address}/transfers", { network: N, address }, {}, { ttl: 60, minPlan: "analyst" }),
};

export type IncludedIndex = Map<string, any>;
export function indexIncluded(body: any): IncludedIndex {
  const m = new Map<string, any>();
  for (const inc of body?.included ?? []) m.set(inc.id, inc);
  return m;
}

/** Normalise a GeckoTerminal-style pool object into a flat record (values untouched). */
export function flattenPool(p: any, inc: IncludedIndex) {
  const a = p?.attributes ?? {};
  const baseId = p?.relationships?.base_token?.data?.id;
  const quoteId = p?.relationships?.quote_token?.data?.id;
  const dexId = p?.relationships?.dex?.data?.id;
  const base = inc.get(baseId)?.attributes;
  const quote = inc.get(quoteId)?.attributes;
  const num = (v: any) => (v === null || v === undefined || v === "" ? null : Number(v));
  return {
    id: p?.id as string,
    address: a.address as string,
    name: a.name as string,
    dex: (inc.get(dexId)?.attributes?.name ?? dexId?.replace(/^solana_/, "")) as string,
    baseMint: (base?.address ?? baseId?.replace(/^solana_/, "")) as string,
    baseSymbol: (base?.symbol ?? a.name?.split(" / ")[0]) as string,
    baseName: base?.name as string | undefined,
    baseImage: base?.image_url as string | undefined,
    baseCoingeckoId: base?.coingecko_coin_id as string | undefined,
    quoteMint: (quote?.address ?? quoteId?.replace(/^solana_/, "")) as string,
    quoteSymbol: (quote?.symbol ?? a.name?.split(" / ")[1]) as string,
    priceUsd: num(a.base_token_price_usd),
    fdvUsd: num(a.fdv_usd),
    mcapUsd: num(a.market_cap_usd),
    reserveUsd: num(a.reserve_in_usd),
    createdAt: a.pool_created_at ? Date.parse(a.pool_created_at) : null,
    change: {
      m5: num(a.price_change_percentage?.m5),
      m15: num(a.price_change_percentage?.m15),
      m30: num(a.price_change_percentage?.m30),
      h1: num(a.price_change_percentage?.h1),
      h6: num(a.price_change_percentage?.h6),
      h24: num(a.price_change_percentage?.h24),
    },
    volume: {
      m5: num(a.volume_usd?.m5),
      m15: num(a.volume_usd?.m15),
      m30: num(a.volume_usd?.m30),
      h1: num(a.volume_usd?.h1),
      h6: num(a.volume_usd?.h6),
      h24: num(a.volume_usd?.h24),
    },
    tx: a.transactions ?? {},
    sentimentUp: num(a.sentiment_vote_positive_percentage),
    susReports: num(a.community_sus_report),
  };
}
export type FlatPool = ReturnType<typeof flattenPool>;
