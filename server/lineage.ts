import { createHash, randomUUID } from "node:crypto";
import { db } from "./store/db.ts";

export type Provider =
  | "coingecko"
  | "geckoterminal"
  | "coingecko-ws"
  | "coingecko-mcp"
  | "solana-rpc"
  | "jupiter"
  | "derived";

/** One concrete data fetch. Every number Provenance shows points at one of these. */
export interface SourceRef {
  id: string;
  provider: Provider;
  endpoint: string; // templated path, e.g. /onchain/networks/{network}/pools/{address}
  url: string; // concrete URL, API key stripped
  params: Record<string, unknown>;
  fetchedAt: number;
  latencyMs: number;
  status: number;
  plan: string;
  cache: boolean;
  /** human link to the same data on a public site */
  viewUrl?: string;
}

/** One grounded fact. `value` is exactly what the source returned (or what a deterministic method derived). */
export interface Evidence {
  id: string;
  key: string;
  label: string;
  value: number | string | boolean | null;
  unit?: "usd" | "pct" | "count" | "ratio" | "bps" | "sec" | "price" | "text" | "bool" | "score";
  display: string;
  sourceId: string;
  path?: string; // JSON path inside the response
  observedAt: number;
  method?: string; // for derived metrics: the exact computation
  derivedFrom?: string[];
  agent?: string;
}

const MAX_MEM = 6000;
const mem = new Map<string, SourceRef & { body?: unknown }>();

export function registerSource(s: Omit<SourceRef, "id">, body?: unknown): SourceRef {
  const ref: SourceRef = { ...s, id: "src_" + randomUUID().slice(0, 12) };
  mem.set(ref.id, { ...ref, body });
  if (mem.size > MAX_MEM) {
    const first = mem.keys().next().value;
    if (first) mem.delete(first);
  }
  return ref;
}

export function getSource(id: string): (SourceRef & { body?: unknown }) | undefined {
  const m = mem.get(id);
  if (m) return m;
  const row = db.prepare("SELECT * FROM sources WHERE id = ?").get(id) as any;
  if (!row) return undefined;
  return {
    id: row.id,
    provider: row.provider,
    endpoint: row.endpoint,
    url: row.url,
    params: JSON.parse(row.params),
    fetchedAt: row.fetched_at,
    latencyMs: row.latency_ms,
    status: row.status,
    plan: row.plan,
    cache: false,
    body: row.body ? JSON.parse(row.body) : undefined,
  };
}

const insertSource = db.prepare(
  `INSERT OR IGNORE INTO sources (id, provider, endpoint, url, params, fetched_at, latency_ms, status, plan, body)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
);

/** Persist the sources a signal depends on, including raw bodies (capped), so the audit trail survives restarts. */
export function persistSources(ids: Iterable<string>) {
  for (const id of new Set(ids)) {
    const s = mem.get(id);
    if (!s) continue;
    let body: string | null = null;
    if (s.body !== undefined) {
      body = JSON.stringify(s.body);
      if (body.length > 400_000) body = JSON.stringify({ truncated: true, bytes: body.length, head: body.slice(0, 20_000) });
    }
    insertSource.run(s.id, s.provider, s.endpoint, s.url, JSON.stringify(s.params), s.fetchedAt, s.latencyMs, s.status, s.plan, body);
  }
}

/** Read a JSON path like data.attributes.reserve_in_usd or ohlcv_list[0][4] */
export function readPath(obj: unknown, path: string): unknown {
  let cur: any = obj;
  for (const part of path.replace(/\[(\d+)\]/g, ".$1").split(".")) {
    if (cur == null) return undefined;
    cur = cur[part];
  }
  return cur;
}

let evSeq = 0;
export function evidenceId() {
  evSeq = (evSeq + 1) % 1e9;
  return "ev_" + Date.now().toString(36) + evSeq.toString(36);
}

const fmtUsd = (n: number) => {
  // sign goes before the dollar: "−$3.8K", never "$-3.8K"
  const a = Math.abs(n);
  const s = n < 0 ? "−" : "";
  return s + (a >= 1e9 ? `$${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `$${(a / 1e6).toFixed(2)}M` : a >= 1e3 ? `$${(a / 1e3).toFixed(1)}K` : `$${a.toFixed(2)}`);
};

export function fmtPrice(n: number) {
  if (!Number.isFinite(n)) return "-";
  if (n === 0) return "$0";
  if (n >= 1) return `$${n.toLocaleString("en-US", { maximumFractionDigits: 4 })}`;
  const digits = Math.max(2, Math.ceil(-Math.log10(n)) + 3);
  return `$${n.toFixed(Math.min(digits, 14))}`;
}

export function formatValue(value: Evidence["value"], unit?: Evidence["unit"]): string {
  if (value === null || value === undefined) return "n/a";
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "string") return value;
  switch (unit) {
    case "usd":
      return fmtUsd(value);
    case "price":
      return fmtPrice(value);
    case "pct":
      return `${value < 0 ? "−" : ""}${Math.abs(value).toFixed(Math.abs(value) < 10 ? 2 : 1)}%`;
    case "bps":
      return Math.abs(value) >= 100_000 ? `${value < 0 ? "−" : ""}over 1,000%` : `${(value / 100).toFixed(2)}%`;
    case "count":
      return Math.round(value).toLocaleString("en-US");
    case "sec":
      return value < 120 ? `${value.toFixed(0)}s` : value < 7200 ? `${(value / 60).toFixed(0)}m` : `${(value / 3600).toFixed(1)}h`;
    case "ratio":
    case "score":
      // whole numbers (an index like 22) read cleaner without decimals
      return `${value < 0 ? "−" : ""}${Number.isInteger(value) ? Math.abs(value) : Math.abs(value).toFixed(2)}`;
    default:
      return Math.abs(value) >= 1000 ? value.toLocaleString("en-US", { maximumFractionDigits: 2 }) : String(+value.toFixed(6));
  }
}

/** Build evidence directly from a source response. Never invents: if the path is missing, value is null. */
export function fromSource(
  source: SourceRef,
  body: unknown,
  path: string,
  key: string,
  label: string,
  unit?: Evidence["unit"],
  agent?: string,
): Evidence {
  const raw = readPath(body, path);
  let value: Evidence["value"] = null;
  if (raw === null || raw === undefined || raw === "") value = null;
  else if (typeof raw === "number" || typeof raw === "boolean") value = raw;
  else if (typeof raw === "string" && unit && unit !== "text" && raw.trim() !== "" && !Number.isNaN(Number(raw))) value = Number(raw);
  else value = typeof raw === "object" ? JSON.stringify(raw) : String(raw);
  return {
    id: evidenceId(),
    key,
    label,
    value,
    unit,
    display: formatValue(value, unit),
    sourceId: source.id,
    path,
    observedAt: source.fetchedAt,
    agent,
  };
}

export function derived(
  key: string,
  label: string,
  value: Evidence["value"],
  unit: Evidence["unit"],
  method: string,
  sourceId: string,
  derivedFrom: string[] = [],
  agent?: string,
): Evidence {
  return {
    id: evidenceId(),
    key,
    label,
    value: typeof value === "number" && !Number.isFinite(value) ? null : value,
    unit,
    display: formatValue(typeof value === "number" && !Number.isFinite(value) ? null : value, unit),
    sourceId,
    observedAt: Date.now(),
    method,
    derivedFrom,
    agent,
  };
}

/** Tamper-evident audit log: each row hashes the previous row. */
export function audit(kind: string, ref: string | null, detail: unknown) {
  const prev = (db.prepare("SELECT hash FROM audit_log ORDER BY seq DESC LIMIT 1").get() as any)?.hash ?? "genesis";
  const ts = Date.now();
  const d = JSON.stringify(detail);
  const hash = createHash("sha256").update(`${prev}|${ts}|${kind}|${ref}|${d}`).digest("hex");
  db.prepare("INSERT INTO audit_log (ts, kind, ref, detail, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?)").run(ts, kind, ref, d, prev, hash);
  return hash;
}

export function verifyAuditChain(): { ok: boolean; rows: number; brokenAt?: number } {
  const rows = db.prepare("SELECT * FROM audit_log ORDER BY seq ASC").all() as any[];
  let prev = "genesis";
  for (const r of rows) {
    const h = createHash("sha256").update(`${prev}|${r.ts}|${r.kind}|${r.ref}|${r.detail}`).digest("hex");
    if (r.prev_hash !== prev || h !== r.hash) return { ok: false, rows: rows.length, brokenAt: r.seq };
    prev = r.hash;
  }
  return { ok: true, rows: rows.length };
}

// ── evidence registry: lets any citation in the UI or chat resolve back to its source ──
const evMem = new Map<string, Evidence>();
export function registerEvidence(list: Evidence[]) {
  for (const e of list) evMem.set(e.id, e);
  while (evMem.size > 20_000) {
    const k = evMem.keys().next().value;
    if (!k) break;
    evMem.delete(k);
  }
}
export function getEvidence(id: string) {
  return evMem.get(id);
}
