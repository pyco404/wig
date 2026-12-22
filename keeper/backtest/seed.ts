// Seeds the keeper's odds table from the 30-day download (run fetch.ts first). The keeper rebuilds it weekly from its
// own samples after that, and seeded outcomes age out after 30 days.
//   DB_PATH=./keeper.db npx tsx backtest/seed.ts
import { DatabaseSync } from "node:sqlite";
import { outcomesFrom, tierOf, TIERS, youngOutcomesFrom } from "../src/odds.ts";
import { OddsStore } from "../src/odds-store.ts";

const BAR = 300;
const cache = new DatabaseSync(new URL("./cache.db", import.meta.url).pathname, { readOnly: true });
const store = new OddsStore(process.env.DB_PATH ?? "./keeper.db");
const tokens = new Map(
  (cache.prepare("SELECT mint, pool, supply, created FROM tokens WHERE tier IS NOT NULL").all() as { mint: string; pool: string; supply: number; created: number | null }[]).map((t) => [`pool:${t.pool}`, t]),
);
const downloadEnd = (cache.prepare("SELECT max(ts) AS ts FROM candles").get() as { ts: number }).ts;
const series = (cache.prepare("SELECT DISTINCT series FROM candles").all() as { series: string }[]).map((r) => r.series);

let total = 0, young = 0;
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
  const out = outcomesFrom(major ? s : info!.mint, prices, endTs, (p) => (major ? "majors" : p * info!.supply >= 1e5 ? tierOf(p * info!.supply) : null));
  store.addOutcomes(out, "backfill");
  total += out.length;
  // Pools created inside the download, with candles from their start: their first day, pooled as young.
  if (!major && info!.created && info!.created > downloadEnd - 29 * 86400 && Math.abs(start - info!.created) < 3 * 3600) {
    const youngOut = youngOutcomesFrom(info!.mint, prices, endTs, 0, (p) => (p * info!.supply >= 1e5 ? "young" : null));
    store.addOutcomes(youngOut, "backfill");
    young += youngOut.length;
    total += youngOut.length;
  }
}
const table = store.rebuild(0, Math.floor(Date.now() / 1000));
const keys = Object.keys(table.points);
console.log(`${total} outcomes (${young} young) from ${series.length} series. Table has ${keys.length} buckets:`, TIERS.map((t) => `${t} ${keys.filter((k) => k.startsWith(t)).length}`).join(", "));
