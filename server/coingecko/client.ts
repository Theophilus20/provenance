import { config, PLAN_RANK, type Plan } from "../config.ts";
import { registerSource, type SourceRef, type Provider } from "../lineage.ts";
import { agentContext, bus } from "../bus.ts";

/**
 * Tiered CoinGecko client.
 *  - pro:    https://pro-api.coingecko.com/api/v3   (x-cg-pro-api-key)
 *  - demo:   https://api.coingecko.com/api/v3       (x-cg-demo-api-key)
 *  - public: https://api.coingecko.com/api/v3 and https://api.geckoterminal.com/api/v2 for /onchain
 * Every response is registered as a SourceRef (lineage), cached with a per-call TTL,
 * rate-limited per host, coalesced when identical requests are in flight, and
 * attributed to the agent that asked for it (AsyncLocalStorage).
 */

export interface CgResult<T = any> {
  ok: boolean;
  data?: T;
  source?: SourceRef;
  status: number;
  error?: string;
  unavailable?: boolean; // plan does not include the endpoint
}

interface Host {
  base: string;
  provider: Provider;
  headers: Record<string, string>;
  rpm: number;
}

const plan: Plan = config.coingecko.plan;

function hostFor(endpoint: string): { host: Host; path: (p: string) => string } {
  const isOnchain = endpoint.startsWith("/onchain");
  if (config.coingecko.proKey && PLAN_RANK[plan] >= PLAN_RANK.basic) {
    const rpm = plan === "basic" ? 250 : plan === "enterprise" ? 2000 : plan === "pro" ? 1000 : 480;
    return { host: hosts.pro(rpm), path: (p) => p };
  }
  if (config.coingecko.demoKey) return { host: hosts.demo, path: (p) => p };
  if (isOnchain) return { host: hosts.gt, path: (p) => p.replace(/^\/onchain/, "") };
  return { host: hosts.public, path: (p) => p };
}

const hosts = {
  pro: (rpm: number): Host => ({
    base: "https://pro-api.coingecko.com/api/v3",
    provider: "coingecko",
    headers: { "x-cg-pro-api-key": config.coingecko.proKey, accept: "application/json" },
    rpm,
  }),
  demo: {
    base: "https://api.coingecko.com/api/v3",
    provider: "coingecko",
    headers: { "x-cg-demo-api-key": config.coingecko.demoKey, accept: "application/json" },
    rpm: 28,
  } as Host,
  public: { base: "https://api.coingecko.com/api/v3", provider: "coingecko", headers: { accept: "application/json" }, rpm: 8 } as Host,
  gt: {
    base: "https://api.geckoterminal.com/api/v2",
    provider: "geckoterminal",
    headers: { accept: "application/json;version=20230302" },
    rpm: 10, // keyless public onchain API is throttled hard per IP; the Analyst key removes this
  } as Host,
};

// ── rate limiting (per host, simple spacing queue) ─────────────────────────
const nextSlot = new Map<string, number>();
async function waitSlot(host: Host) {
  const gap = 60_000 / host.rpm;
  const now = Date.now();
  const slot = Math.max(now, nextSlot.get(host.base) ?? 0);
  nextSlot.set(host.base, slot + gap);
  if (slot > now) await new Promise((r) => setTimeout(r, slot - now));
}

// ── cache + coalescing ─────────────────────────────────────────────────────
const cache = new Map<string, { exp: number; res: CgResult }>();
const inflight = new Map<string, Promise<CgResult>>();
const unavailableEndpoints = new Map<string, string>();

export const cgStats = { calls: 0, cacheHits: 0, errors: 0, unavailable: 0, bytes: 0, byEndpoint: new Map<string, number>() };

export interface CgOpts {
  ttl?: number; // seconds
  minPlan?: Plan;
  noCache?: boolean;
}

function viewUrlFor(endpoint: string, pathParams: Record<string, string>): string | undefined {
  if (pathParams.pool_address || (endpoint.includes("/pools/{address}") && pathParams.address))
    return `https://www.geckoterminal.com/${pathParams.network ?? "solana"}/pools/${pathParams.pool_address ?? pathParams.address}`;
  if (endpoint.includes("/tokens/{address}") || endpoint.includes("/tokens/{token_address}"))
    return `https://www.geckoterminal.com/${pathParams.network ?? "solana"}/tokens/${pathParams.address ?? pathParams.token_address}`;
  if (endpoint.startsWith("/coins/{id}") && pathParams.id) return `https://www.coingecko.com/en/coins/${pathParams.id}`;
  if (endpoint.startsWith("/coins/categories")) return "https://www.coingecko.com/en/categories";
  if (endpoint === "/search/trending") return "https://www.coingecko.com/en/highlights/trending-crypto";
  if (endpoint.startsWith("/onchain/networks/{network}/new_pools")) return "https://www.geckoterminal.com/solana/pools?sort=-pool_created_at";
  if (endpoint.includes("trending_pools")) return "https://www.geckoterminal.com/solana/pools";
  return undefined;
}

export async function cg<T = any>(
  endpoint: string,
  pathParams: Record<string, string> = {},
  query: Record<string, string | number | boolean | undefined> = {},
  opts: CgOpts = {},
): Promise<CgResult<T>> {
  const minPlan = opts.minPlan ?? "public";
  if (PLAN_RANK[plan] < PLAN_RANK[minPlan] || unavailableEndpoints.has(endpoint)) {
    cgStats.unavailable++;
    return {
      ok: false,
      status: 0,
      unavailable: true,
      error: unavailableEndpoints.get(endpoint) ?? `${endpoint} requires the ${minPlan} plan (current: ${plan})`,
    };
  }
  const { host, path: mapPath } = hostFor(endpoint);
  let p = endpoint;
  for (const [k, v] of Object.entries(pathParams)) p = p.replace(`{${k}}`, encodeURIComponent(v).replace(/%2C/g, ","));
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "") qs.set(k, String(v));
  const url = `${host.base}${mapPath(p)}${qs.size ? "?" + qs.toString() : ""}`;
  const ttl = opts.ttl ?? 30;

  if (!opts.noCache) {
    const hit = cache.get(url);
    if (hit && hit.exp > Date.now()) {
      cgStats.cacheHits++;
      return { ...hit.res, source: hit.res.source ? { ...hit.res.source, cache: true } : undefined } as CgResult<T>;
    }
    const pending = inflight.get(url);
    if (pending) return pending as Promise<CgResult<T>>;
  }

  const ctx = agentContext.getStore();
  const run = (async (): Promise<CgResult> => {
    let attempt = 0;
    while (true) {
      await waitSlot(host);
      const t0 = performance.now();
      let status = 0;
      try {
        const res = await fetch(url, { headers: host.headers, signal: AbortSignal.timeout(20_000) });
        status = res.status;
        const text = await res.text();
        const latencyMs = Math.round(performance.now() - t0);
        cgStats.calls++;
        cgStats.bytes += text.length;
        cgStats.byEndpoint.set(endpoint, (cgStats.byEndpoint.get(endpoint) ?? 0) + 1);
        if (status === 429 && attempt < 5) {
          attempt++;
          const ra = Number(res.headers.get("retry-after")) || Math.min(30, 2 ** attempt * 3);
          bus.emitEvent({ agent: ctx?.agent ?? "system", type: "status", runId: ctx?.runId ?? null, text: `busy moment at the data source, retrying in ${ra}s` });
          await new Promise((r) => setTimeout(r, ra * 1000));
          continue;
        }
        let body: any = null;
        try {
          body = text ? JSON.parse(text) : null;
        } catch {
          body = { raw: text.slice(0, 500) };
        }
        const source = registerSource(
          {
            provider: host.provider,
            endpoint,
            url: url,
            params: { ...pathParams, ...query },
            fetchedAt: Date.now(),
            latencyMs,
            status,
            plan,
            cache: false,
            viewUrl: viewUrlFor(endpoint, pathParams),
          },
          body,
        );
        bus.emitEvent({
          agent: ctx?.agent ?? "system",
          runId: ctx?.runId ?? null,
          type: "call",
          text: `GET ${mapPath(p)}${qs.size ? "?" + qs.toString() : ""}`,
          provider: host.provider,
          endpoint,
          latencyMs,
          data: { status, sourceId: source.id, bytes: text.length },
        });
        if (!res.ok) {
          cgStats.errors++;
          const msg = body?.status?.error_message || body?.error || body?.errors?.[0]?.title || `HTTP ${status}`;
          if (status === 401 || status === 403) {
            // plan-gated endpoint (exclusive / pro-only): remember and fail closed
            unavailableEndpoints.set(endpoint, `${endpoint}: ${msg}`);
            return { ok: false, status, source, error: String(msg), unavailable: true };
          }
          return { ok: false, status, source, error: String(msg) };
        }
        return { ok: true, status, data: body, source };
      } catch (e: any) {
        cgStats.errors++;
        if (attempt < 2) {
          attempt++;
          await new Promise((r) => setTimeout(r, 800 * attempt));
          continue;
        }
        return { ok: false, status, error: e?.message ?? String(e) };
      }
    }
  })();

  inflight.set(url, run);
  try {
    const res = await run;
    if (res.ok && !opts.noCache) cache.set(url, { exp: Date.now() + ttl * 1000, res });
    return res as CgResult<T>;
  } finally {
    inflight.delete(url);
  }
}

export function cgInfo() {
  const { host } = hostFor("/ping");
  const { host: oh } = hostFor("/onchain/networks");
  return {
    plan,
    restBase: host.base,
    onchainBase: oh.base,
    websocket: Boolean(config.coingecko.proKey && PLAN_RANK[plan] >= PLAN_RANK.basic),
    stats: {
      calls: cgStats.calls,
      cacheHits: cgStats.cacheHits,
      errors: cgStats.errors,
      unavailable: cgStats.unavailable,
      bytes: cgStats.bytes,
      endpointsUsed: cgStats.byEndpoint.size,
      byEndpoint: Object.fromEntries([...cgStats.byEndpoint.entries()].sort((a, b) => b[1] - a[1])),
    },
    gated: Object.fromEntries(unavailableEndpoints),
  };
}

/** Milliseconds of queued requests ahead of a new call to this endpoint's host (used for back-pressure). */
export function backlogMs(endpoint: string) {
  const { host } = hostFor(endpoint);
  return Math.max(0, (nextSlot.get(host.base) ?? 0) - Date.now());
}
