// Seeds the keeper's odds table. With the 30-day download (run fetch.ts first) it measures the outcomes and also writes
// them to backtest/outcomes.csv.gz, which the repository keeps; without it, it reads that file. The keeper rebuilds the
// table weekly from its own samples after that, and seeded outcomes age out after 30 days. A keeper with no table seeds
// itself from the file on start.
//   DB_PATH=./keeper.db npx tsx backtest/seed.ts
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { type Outcome, outcomesFrom, tierOf, TIERS, youngOutcomesFrom } from "../src/odds.ts";
import { OddsStore } from "../src/odds-store.ts";
import { readSeed, SEED_FILE, writeSeed } from "../src/odds-seed.ts";

const BAR = 300;
const CACHE = new URL("./cache.db", import.meta.url).pathname;

/** Every outcome in the download: hourly calls on each token, and on young ones their first day as well. */
function measure(): (Outcome & { open: number })[] {
  const cache = new DatabaseSync(CACHE, { readOnly: true });
  const tokens = new Map(
    (cache.prepare("SELECT mint, pool, supply, created FROM tokens WHERE tier IS NOT NULL").all() as { mint: string; pool: string; supply: number; created: number | null }[]).map((t) => [`pool:${t.pool}`, t]),
  );
  const downloadEnd = (cache.prepare("SELECT max(ts) AS ts FROM candles").get() as { ts: number }).ts;
  const series = (cache.prepare("SELECT DISTINCT series FROM candles").all() as { series: string }[]).map((r) => r.series);
  const all: (Outcome & { open: number })[] = [];
  for (const s of series) {
    const major = s.startsWith("major:");
    const info = tokens.get(s);
    if (!major && !info) continue;
    const rows = cache.prepare("SELECT ts, o, h, l, c FROM candles WHERE series = ? ORDER BY ts").all(s) as { ts: number; o: number; h: number; l: number; c: number }[];
    if (rows.length < 30) continue;
    const start = rows[0].ts, n = (rows.at(-1)!.ts - start) / BAR + 1;
    // Bars as the keeper makes them: 5-minute TWAPs, a bar with no trades keeping the last price.
    const prices = new Float64Array(n);
    for (let i = 0, j = 0; i < n; i++) {
      if (j < rows.length && rows[j].ts === start + i * BAR) { const r = rows[j++]; prices[i] = (r.o + r.h + r.l + r.c) / 4; }
      else prices[i] = prices[i - 1];
    }
    // Candles are stamped with their start; the bar ends 5 minutes later.
    const endTs = rows.at(-1)!.ts + BAR;
    all.push(...outcomesFrom(major ? s : info!.mint, prices, endTs, (p) => (major ? "majors" : p * info!.supply >= 1e5 ? tierOf(p * info!.supply) : null)));
    // Pools created inside the download, with candles from their start: their first day, pooled as young.
    if (!major && info!.created && info!.created > downloadEnd - 29 * 86400 && Math.abs(start - info!.created) < 3 * 3600)
      all.push(...youngOutcomesFrom(info!.mint, prices, endTs, 0, (p) => (p * info!.supply >= 1e5 ? "young" : null)));
  }
  writeSeed(all);
  return all;
}

const fromDownload = existsSync(CACHE);
const all = fromDownload ? measure() : readSeed();
const store = new OddsStore(process.env.DB_PATH ?? "./keeper.db");
store.addOutcomes(all, "backfill");
const table = store.rebuild(0, Math.floor(Date.now() / 1000));
const keys = Object.keys(table.points);
console.log(`${all.length} outcomes (${all.filter((o) => o.tier === "young").length} young) ${fromDownload ? "measured on the download, also written to" : "read from"} ${SEED_FILE}.`,
  `Table has ${keys.length} buckets:`, TIERS.map((t) => `${t} ${keys.filter((k) => k.startsWith(t)).length}`).join(", "));
