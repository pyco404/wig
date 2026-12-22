// The outcomes the odds table is first built from, measured on the 30-day download (backtest/seed.ts), in a small
// file the repository keeps so a fresh keeper can build its table without the download.
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Dir, Outcome, Tier } from "./odds";
import type { OddsStore } from "./odds-store";

export const SEED_FILE = new URL("../backtest/outcomes.csv.gz", import.meta.url).pathname;

type Row = Outcome & { open: number };

/** One JSON line naming the tokens, then `token index,u|d,hours,open,tier,reach` per outcome. */
export function writeSeed(rows: Row[], path = SEED_FILE) {
  const tokens = [...new Set(rows.map((r) => r.token))].sort();
  const index = new Map(tokens.map((t, i) => [t, i]));
  const lines = rows.map((r) => `${index.get(r.token)},${r.dir === "up" ? "u" : "d"},${r.hours},${r.open},${r.tier},${r.reach.toFixed(4)}`);
  writeFileSync(path, gzipSync([JSON.stringify({ tokens }), ...lines].join("\n"), { level: 9 }));
}

export function readSeed(path = SEED_FILE): Row[] {
  const [head, ...lines] = gunzipSync(readFileSync(path)).toString("utf8").split("\n");
  const { tokens } = JSON.parse(head) as { tokens: string[] };
  return lines.filter(Boolean).map((l) => {
    const [t, d, hours, open, tier, reach] = l.split(",");
    return { token: tokens[+t], dir: (d === "u" ? "up" : "down") as Dir, hours: +hours, open: +open, tier: tier as Tier, reach: +reach };
  });
}

/** Builds the first odds table from the seed file, if there isn't one yet. Returns how many outcomes it added. */
export function seedIfEmpty(store: OddsStore, now: number, path = SEED_FILE): number {
  if (store.table()) return 0;
  const rows = readSeed(path);
  store.addOutcomes(rows, "backfill");
  store.rebuild(0, now);
  return rows.length;
}
