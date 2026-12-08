import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";

// DATA_DIR points the database at a persistent disk on hosts that wipe the app folder on each deploy
const dir = path.resolve(process.env.DATA_DIR || "data");
mkdirSync(dir, { recursive: true });

export const db = new DatabaseSync(path.join(dir, "provenance.db"));
db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");

db.exec(`
CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  url TEXT NOT NULL,
  params TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  latency_ms INTEGER,
  status INTEGER,
  plan TEXT,
  body TEXT
);
CREATE TABLE IF NOT EXISTS signals (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  mint TEXT NOT NULL,
  pool TEXT,
  symbol TEXT,
  name TEXT,
  direction TEXT NOT NULL,
  score REAL NOT NULL,
  confidence REAL NOT NULL,
  regime TEXT,
  entry_price REAL,
  entry_source TEXT,
  expected_move_pct REAL,
  horizon_hours REAL,
  verdict TEXT NOT NULL,
  families TEXT NOT NULL,
  payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS evaluations (
  id TEXT PRIMARY KEY,
  signal_id TEXT NOT NULL,
  horizon_hours REAL NOT NULL,
  due_at INTEGER NOT NULL,
  evaluated_at INTEGER,
  exit_price REAL,
  return_pct REAL,
  mfe_pct REAL,
  mae_pct REAL,
  outcome TEXT,
  score REAL,
  source_id TEXT,
  kind TEXT NOT NULL DEFAULT 'live'
);
CREATE INDEX IF NOT EXISTS ix_eval_due ON evaluations(evaluated_at, due_at);
CREATE TABLE IF NOT EXISTS weights (
  family TEXT NOT NULL,
  regime TEXT NOT NULL,
  hits REAL NOT NULL,
  misses REAL NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (family, regime)
);
CREATE TABLE IF NOT EXISTS audit_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  kind TEXT NOT NULL,
  ref TEXT,
  detail TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS kv (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);
`);

// research is private to the browser that asked for it (older rows without an owner are shown to nobody)
try {
  db.exec("ALTER TABLE signals ADD COLUMN owner TEXT");
} catch {}
db.exec("CREATE INDEX IF NOT EXISTS idx_signals_owner ON signals(owner, created_at)");

/** Small persisted settings (autonomous patrol state, intervals) that must survive restarts. */
export function kvGet<T>(k: string, fallback: T): T {
  const row = db.prepare("SELECT v FROM kv WHERE k = ?").get(k) as { v: string } | undefined;
  if (!row) return fallback;
  try {
    return JSON.parse(row.v) as T;
  } catch {
    return fallback;
  }
}
export function kvSet(k: string, v: unknown) {
  db.prepare("INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(k, JSON.stringify(v));
}
