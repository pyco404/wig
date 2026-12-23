// Downloads 5-minute candles for recent launches, from their first pool's start through their first 16 days (15 days of
// calls plus the longest deadline), into backtest/launches.db, for the young-token report (young.ts). Safe to stop and
// run again: it resumes.
//
// Launches: every token the keeper and the 30-day download have seen that launched in the last LAUNCH_DAYS, including
// ones that have since died, sampled by a hash of the mint (fixed, and not biased towards the biggest). The keeper
// only listed tokens with some liquidity, so tokens that never reached it are missing: the report says so.
//
// Prices come from GeckoTerminal. A token that graduated from a launchpad curve to a pool trades in two places one
// after the other, so candles come from its oldest pool and from its main pool, and the main pool's win where both trade.
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";

const LAUNCH_DAYS = Number(process.env.LAUNCH_DAYS ?? 45);
const MAX = Number(process.env.LAUNCHES ?? 200);
/** Seconds between requests. GeckoTerminal's free API allows about 30 a minute; a 429 waits a minute and retries. */
const PACE = Number(process.env.GT_PACE ?? 2.5);
const SPAN = 16 * 86400;
const GT = "https://api.geckoterminal.com/api/v2/networks/solana";
const UA = { "user-agent": "Mozilla/5.0 (backtest)", accept: "application/json" };
const now = Math.floor(Date.now() / 1000);
const here = (f: string) => new URL(`./${f}`, import.meta.url).pathname;

const db = new DatabaseSync(here("launches.db"));
db.exec(`PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS launches (mint TEXT PRIMARY KEY, symbol TEXT, supply REAL, created INTEGER, first_pool TEXT, main_pool TEXT, picked INTEGER);
  CREATE TABLE IF NOT EXISTS candles (mint TEXT, pool TEXT, ts INTEGER, o REAL, h REAL, l REAL, c REAL, v REAL, PRIMARY KEY (mint, pool, ts));
  CREATE TABLE IF NOT EXISTS done (mint TEXT, pool TEXT, oldest INTEGER, PRIMARY KEY (mint, pool))`);
const log = (m: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);
const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));

let last = 0;
async function gt<T>(path: string): Promise<T> {
  for (let tries = 0; ; tries++) {
    await sleep(Math.max(0, PACE - (Date.now() - last) / 1000));
    last = Date.now();
    const res = await fetch(`${GT}${path}`, { headers: UA, signal: AbortSignal.timeout(30_000) }).catch(() => null);
    if (res?.ok) return (await res.json()) as T;
    if (res?.status === 404) return {} as T;
    if (tries > 8) throw new Error(`${path}: ${res?.status ?? "network error"}`);
    await sleep(res?.status === 429 ? 60 : 15);
  }
}

// 1. Every token seen, from the keeper's database and the 30-day download.
const seen = new Set<string>();
for (const [file, sql] of [["../keeper.db", "SELECT mint FROM tokens WHERE category != 'majors'"], ["cache.db", "SELECT mint FROM tokens"]] as const) {
  if (!existsSync(here(file))) continue;
  const other = new DatabaseSync(here(file), { readOnly: true });
  for (const r of other.prepare(sql).all() as { mint: string }[]) seen.add(r.mint);
  other.close();
}
for (const m of (process.env.EXTRA_MINTS ?? "").split(",").filter(Boolean)) seen.add(m);

// 2. Their pools: when each token's oldest pool was made, and its main pool.
const known = new Set((db.prepare("SELECT mint FROM launches").all() as { mint: string }[]).map((r) => r.mint));
const todo = [...seen].filter((m) => !known.has(m));
type Token = { id: string; attributes: Record<string, string | null>; relationships: { top_pools: { data: { id: string }[] } } };
type Pool = { id: string; attributes: { pool_created_at: string | null } };
for (let i = 0; i < todo.length; i += 30) {
  const { data = [], included = [] } = await gt<{ data?: Token[]; included?: Pool[] }>(`/tokens/multi/${todo.slice(i, i + 30).join(",")}?include=top_pools`);
  const created = new Map(included.map((p) => [p.id, p.attributes.pool_created_at ? Math.floor(Date.parse(p.attributes.pool_created_at) / 1000) : Infinity]));
  for (const t of data) {
    const a = t.attributes;
    const pools = t.relationships.top_pools.data.map((p) => p.id).filter((id) => created.has(id));
    if (!pools.length) continue;
    const first = pools.reduce((x, y) => (created.get(y)! < created.get(x)! ? y : x));
    const start = created.get(first)!;
    db.prepare("INSERT OR REPLACE INTO launches VALUES (?, ?, ?, ?, ?, ?, NULL)").run(a.address!, a.symbol, Number(a.total_supply) / 10 ** Number(a.decimals),
      Number.isFinite(start) ? start : null, first.replace("solana_", ""), pools[0].replace("solana_", ""));
  }
  log(`pools ${Math.min(i + 30, todo.length)}/${todo.length}`);
}

// 3. The sample: launched in the last LAUNCH_DAYS, at least a day ago.
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const rows = db.prepare("SELECT mint, created FROM launches WHERE created IS NOT NULL").all() as { mint: string; created: number }[];
const recent = rows.filter((r) => r.created >= now - LAUNCH_DAYS * 86400 && r.created <= now - 86400).sort((a, b) => hash(a.mint).localeCompare(hash(b.mint)));
db.exec("UPDATE launches SET picked = NULL");
for (const r of recent.slice(0, MAX)) db.prepare("UPDATE launches SET picked = 1 WHERE mint = ?").run(r.mint);
const picked = db.prepare("SELECT mint, created, first_pool, main_pool FROM launches WHERE picked = 1").all() as { mint: string; created: number; first_pool: string; main_pool: string }[];
log(`sample: ${picked.length} of ${recent.length} launches from the last ${LAUNCH_DAYS} days (${seen.size} tokens seen)`);

// 4. Candles, newest first, 1000 at a time, from the end of the token's first 16 days back to its launch.
for (const [i, t] of picked.entries()) {
  for (const pool of new Set([t.main_pool, t.first_pool])) {
    const state = db.prepare("SELECT oldest FROM done WHERE mint = ? AND pool = ?").get(t.mint, pool) as { oldest: number } | undefined;
    if (state && state.oldest <= t.created) continue;
    let before = state?.oldest ?? Math.min(now, t.created + SPAN);
    for (;;) {
      type Ohlcv = { data?: { attributes: { ohlcv_list: number[][] } } };
      const d = await gt<Ohlcv>(`/pools/${pool}/ohlcv/minute?aggregate=5&limit=1000&before_timestamp=${before}&currency=usd&token=${t.mint}`);
      const list = d.data?.attributes.ohlcv_list ?? [];
      const put = db.prepare("INSERT OR REPLACE INTO candles VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
      for (const [ts, o, h, l, c, v] of list) put.run(t.mint, pool, ts, o, h, l, c, v);
      before = list.length < 1000 ? t.created : Math.min(...list.map((x) => x[0]));
      db.prepare("INSERT OR REPLACE INTO done VALUES (?, ?, ?)").run(t.mint, pool, before);
      if (before <= t.created) break;
    }
  }
  if ((i + 1) % 10 === 0 || i === picked.length - 1) log(`candles ${i + 1}/${picked.length}`);
}
log("LAUNCHES DONE");
