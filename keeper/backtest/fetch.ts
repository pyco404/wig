// Downloads 30 days of 5-minute candles for the backtest into backtest/cache.db. Safe to stop and run again: it resumes.
// Tokens: everything the keeper has seen (keeper.db), sampled by market cap tier, plus some that have since died.
// Prices come from GeckoTerminal, whose free API allows about 5 requests a minute.
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";

const DAYS = 30;
const PER_TIER = Number(process.env.PER_TIER ?? 10);
const DEAD = Number(process.env.DEAD ?? 10);
const GT = "https://api.geckoterminal.com/api/v2/networks/solana";
const UA = { "user-agent": "Mozilla/5.0 (backtest)", accept: "application/json" };
const now = Math.floor(Date.now() / 1000);
const since = now - DAYS * 86400;

const db = new DatabaseSync(new URL("./cache.db", import.meta.url).pathname);
db.exec(`PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS tokens (mint TEXT PRIMARY KEY, symbol TEXT, supply REAL, fdv REAL, liquidity REAL, pool TEXT, created INTEGER, tier TEXT);
  CREATE TABLE IF NOT EXISTS candles (series TEXT, ts INTEGER, o REAL, h REAL, l REAL, c REAL, v REAL, PRIMARY KEY (series, ts));
  CREATE TABLE IF NOT EXISTS done (series TEXT PRIMARY KEY, oldest INTEGER)`);
const log = (m: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);
const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));

let last = 0;
/** GeckoTerminal, paced and retried through rate limits. */
async function gt<T>(path: string): Promise<T> {
  for (let tries = 0; ; tries++) {
    await sleep(Math.max(0, 12.5 - (Date.now() - last) / 1000));
    last = Date.now();
    const res = await fetch(`${GT}${path}`, { headers: UA, signal: AbortSignal.timeout(30_000) }).catch(() => null);
    if (res?.ok) return (await res.json()) as T;
    if (tries > 8) throw new Error(`${path}: ${res?.status ?? "network error"}`);
    await sleep(res?.status === 429 ? 60 : 15);
  }
}

// 1. Token details, 30 at a time.
const keeperDb = new DatabaseSync(new URL("../keeper.db", import.meta.url).pathname, { readOnly: true });
const mints = (keeperDb.prepare("SELECT mint FROM tokens WHERE category != 'majors'").all() as { mint: string }[]).map((r) => r.mint);
const known = new Set((db.prepare("SELECT mint FROM tokens").all() as { mint: string }[]).map((r) => r.mint));
const todo = mints.filter((m) => !known.has(m));
type Token = { id: string; attributes: Record<string, string | null>; relationships: { top_pools: { data: { id: string }[] } } };
type Pool = { id: string; attributes: { reserve_in_usd: string; pool_created_at: string } };
for (let i = 0; i < todo.length; i += 30) {
  const { data, included = [] } = await gt<{ data: Token[]; included?: Pool[] }>(`/tokens/multi/${todo.slice(i, i + 30).join(",")}?include=top_pools`);
  const pools = new Map(included.map((p) => [p.id, p.attributes]));
  for (const t of data) {
    const a = t.attributes;
    const top = t.relationships.top_pools.data[0]?.id;
    const pool = top ? pools.get(top) : undefined;
    db.prepare("INSERT OR REPLACE INTO tokens VALUES (?, ?, ?, ?, ?, ?, ?, NULL)").run(
      a.address!, a.symbol, Number(a.total_supply) / 10 ** Number(a.decimals), Number(a.fdv_usd ?? 0), Number(a.total_reserve_in_usd ?? 0),
      top?.replace("solana_", "") ?? null, pool ? Math.floor(Date.parse(pool.pool_created_at) / 1000) : null);
  }
  log(`token details ${Math.min(i + 30, todo.length)}/${todo.length}`);
}

// 2. The sample: up to PER_TIER per tier by today's market cap, and DEAD that have fallen below $100k after at least
// two days of history. Picked by a hash of the mint, so it's fixed but not biased towards the biggest.
const tierOf = (fdv: number) => (fdv >= 1e8 ? "100M+" : fdv >= 1e7 ? "10M-100M" : fdv >= 1e6 ? "1M-10M" : fdv >= 1e5 ? "100k-1M" : "below 100k");
const rows = db.prepare("SELECT mint, fdv, pool, created FROM tokens").all() as { mint: string; fdv: number; pool: string | null; created: number | null }[];
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const picked: { mint: string; pool: string; tier: string }[] = [];
for (const tier of ["100k-1M", "1M-10M", "10M-100M", "100M+", "below 100k"]) {
  const pool = rows.filter((r) => r.pool && tierOf(r.fdv) === tier && (tier !== "below 100k" || (r.created ?? now) < now - 2 * 86400))
    .sort((a, b) => hash(a.mint).localeCompare(hash(b.mint)));
  for (const r of pool.slice(0, tier === "below 100k" ? DEAD : PER_TIER)) picked.push({ mint: r.mint, pool: r.pool!, tier });
}
for (const p of picked) db.prepare("UPDATE tokens SET tier = ? WHERE mint = ?").run(p.tier, p.mint);
log(`sample: ${picked.length} tokens (${PER_TIER} per tier, ${DEAD} that died)`);

// 3. Majors, priced in their USDC pools.
const MAJORS: Record<string, { mint: string; pool: string }> = {
  SOL: { mint: "So11111111111111111111111111111111111111112", pool: "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2" },
};
for (const [name, mint] of [["cbBTC", "cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij"], ["WETH", "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs"]]) {
  const { data } = await gt<{ data: { relationships: { top_pools: { data: { id: string }[] } } } }>(`/tokens/${mint}?include=top_pools`);
  MAJORS[name] = { mint, pool: data.relationships.top_pools.data[0].id.replace("solana_", "") };
}
const jobs = [
  ...Object.entries(MAJORS).map(([name, m]) => ({ series: `major:${name}`, pool: m.pool, mint: m.mint, tier: "major" })),
  ...picked.map((p) => ({ series: `pool:${p.pool}`, pool: p.pool, mint: p.mint, tier: p.tier })),
];

// 4. Token candles, newest first, 1000 at a time, until 30 days back or the pool's start.
for (const [i, p] of jobs.entries()) {
  const { series } = p;
  const state = db.prepare("SELECT oldest FROM done WHERE series = ?").get(series) as { oldest: number } | undefined;
  if (state && state.oldest <= since) continue;
  let before = state?.oldest ?? now;
  for (;;) {
    type Ohlcv = { data?: { attributes: { ohlcv_list: number[][] } } };
    const d = await gt<Ohlcv>(`/pools/${p.pool}/ohlcv/minute?aggregate=5&limit=1000&before_timestamp=${before}&currency=usd&token=${p.mint}`);
    const list = d.data?.attributes.ohlcv_list ?? [];
    for (const [t, o, h, l, c, v] of list) db.prepare("INSERT OR REPLACE INTO candles VALUES (?, ?, ?, ?, ?, ?, ?)").run(series, t, o, h, l, c, v);
    const oldest = list.length ? Math.min(...list.map((x) => x[0])) : since;
    before = list.length < 1000 ? since : oldest;
    db.prepare("INSERT OR REPLACE INTO done VALUES (?, ?)").run(series, before);
    if (before <= since) break;
  }
  log(`candles ${i + 1}/${jobs.length} (${p.tier})`);
}
log("FETCH DONE");
