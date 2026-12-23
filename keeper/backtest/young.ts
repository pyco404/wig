// The young-token report: how the odds would have done on new launches, by age when called. Two buckets, as the keeper
// prices them: 1–24h (the pooled young-token bucket, +10% edge, one call paying at most 0.25% of the vault) and 1–15
// days (the normal tables by market cap). Walk-forward, like empirical.ts: the tables are rebuilt every 7 days from
// the calls that had settled by then (the 30-day seed plus the launches), and each week is priced only with tables
// built before it. Callers spread their targets evenly over the slider.
//
// Then what-ifs for tuning: the vault's P&L with more or less edge, and a 100 SOL vault with other per-call caps.
// With KEEPER_DB=path/to/keeper.db, the keeper's own logs of quotes and results on new launches are added.
//
// Run backtest/launches.ts first (pnpm report:young does both). Writes backtest/report-young.md.
import { DatabaseSync } from "node:sqlite";
import { existsSync, writeFileSync } from "node:fs";
import { DEADLINES, RULES, buildTable, outcomesFrom, quote, tierOf, youngOutcomesFrom, zRange, type Dir, type Outcome, type Table, type Tier } from "../src/odds.ts";
import { readSeed } from "../src/odds-seed.ts";

const BAR = 300, HOUR = 3600, DAY = 86400, LAUNCH_DAYS = 15;
const here = (f: string) => new URL(`./${f}`, import.meta.url).pathname;
if (!existsSync(here("launches.db"))) throw new Error("No backtest/launches.db: run `npx tsx backtest/launches.ts` first.");
const db = new DatabaseSync(here("launches.db"), { readOnly: true });

// ---- Prices: each launch's 5-minute TWAP bars from its first candle, gaps carried forward (no trades, no move) ----

type Launch = { mint: string; symbol: string; supply: number; created: number; first_pool: string; main_pool: string };
const launches = db.prepare("SELECT mint, symbol, supply, created, first_pool, main_pool FROM launches WHERE picked = 1").all() as Launch[];
const end = (db.prepare("SELECT max(ts) AS t FROM candles").get() as { t: number | null }).t ?? 0;
type Candle = { pool: string; ts: number; o: number; h: number; l: number; c: number };

type Bucket = "1-24h" | "1-15d";
type Entry = Outcome & { open: number; settle: number; bucket: Bucket; ageHours: number };
const entries: Entry[] = [];
let fromBirth = 0, usable = 0;
for (const l of launches) {
  const candles = db.prepare("SELECT pool, ts, o, h, l, c FROM candles WHERE mint = ? ORDER BY ts").all(l.mint) as Candle[];
  const byTs = new Map<number, Candle>();
  // The main pool wins where both trade.
  for (const c of candles) if (!byTs.has(c.ts) || c.pool === l.main_pool) byTs.set(c.ts, c);
  if (byTs.size < 24) continue;
  const first = Math.min(...byTs.keys());
  const last = Math.min(end, first + (LAUNCH_DAYS + 1) * DAY);
  const n = Math.floor((last - first) / BAR) + 1;
  const prices = new Float64Array(n);
  let close = 0;
  for (let i = 0; i < n; i++) {
    const c = byTs.get(first + i * BAR);
    if (c) { prices[i] = (c.o + c.h + c.l + c.c) / 4; close = c.c; } else prices[i] = close;
  }
  const endTs = first + (n - 1) * BAR;
  const mcapTier = (p: number): Tier | null => (p * l.supply >= 1e5 ? tierOf(p * l.supply) : null);
  usable++;
  // Its first day counts only if the candles start with the token, not partway through.
  if (Math.abs(first - l.created) < 3 * HOUR) {
    fromBirth++;
    for (const o of youngOutcomesFrom(l.mint, prices, endTs, 0, (p) => (mcapTier(p) ? "young" : null)))
      entries.push({ ...o, settle: o.open + o.hours * HOUR, bucket: "1-24h", ageHours: (o.open - first) / HOUR });
  }
  const born = Math.min(first, l.created);
  for (const o of outcomesFrom(l.mint, prices, endTs, mcapTier)) {
    const age = (o.open - born) / HOUR;
    if (age >= 24 && age <= LAUNCH_DAYS * 24) entries.push({ ...o, settle: o.open + o.hours * HOUR, bucket: "1-15d", ageHours: age });
  }
}
entries.sort((a, b) => a.open - b.open);
if (!entries.length) throw new Error("No launch has enough candles yet. Let backtest/launches.ts finish first.");

// ---- Walk forward ----

const seed = readSeed().map((o) => ({ ...o, settle: o.open + o.hours * HOUR }));
const training = [...seed, ...entries].sort((a, b) => a.settle - b.settle);
const firstOpen = entries[0].open;
type Call = { e: Entry; z: number; chance: number; edge: number; M: number; thin: boolean; hit: boolean };
const calls: Call[] = [];
const SPREAD = 6;
let priced = 0, unpriced = 0, weeks = 0;
const tables: { from: number; table: Table }[] = [];
for (let from = firstOpen + 14 * DAY; from < end; from += 7 * DAY) {
  const table = buildTable(training.filter((o) => o.settle <= from), from);
  tables.push({ from, table });
  weeks++;
  for (const e of entries) {
    if (e.open < from || e.open >= from + 7 * DAY) continue;
    const range = zRange(table, e.tier, e.dir, e.hours);
    if (!range) { unpriced++; continue; }
    priced++;
    for (let k = 0; k < SPREAD; k++) {
      const z = range[0] + ((k + 0.5) / SPREAD) * (range[1] - range[0]);
      const q = quote(table, e.tier, e.dir, e.hours, z);
      if (q) calls.push({ e, z, chance: q.chance, edge: q.edge, M: q.multiplier, thin: q.thin, hit: e.reach >= z });
    }
  }
}

// ---- Report ----

const out: string[] = [];
const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
const signed = (x: number) => `${x >= 0 ? "+" : ""}${(100 * x).toFixed(1)}%`;
const table = (head: string[], body: (string | number)[][]) => out.push(`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...body.map((r) => `| ${r.join(" | ")} |`), "");
/** The vault's result per unit at risk: a miss keeps it, a hit pays M − 1 on top. `extra` adds edge (negative: less). */
const pnlOf = (c: Call, extra = 0) => {
  if (!c.hit) return 1;
  const M = Math.min((1 - (c.edge + extra)) / c.chance, RULES.maxMultiplier);
  return -(M - 1);
};
const stats = (cs: Call[]) => {
  if (!cs.length) return [0, 0, "", "", ""];
  const shown = cs.reduce((a, c) => a + c.chance, 0) / cs.length, actual = cs.filter((c) => c.hit).length / cs.length;
  return [cs.length, new Set(cs.map((c) => c.e.token)).size, pct(shown), pct(actual), signed(cs.reduce((a, c) => a + pnlOf(c), 0) / cs.length)];
};
const H = ["calls", "tokens", "shown", "actual", "vault P&L"];
const BUCKETS: Bucket[] = ["1-24h", "1-15d"];
const NAME: Record<Bucket, string> = { "1-24h": "1–24h (young bucket)", "1-15d": "1–15 days (market-cap tiers)" };
const of = (b: Bucket) => calls.filter((c) => c.e.bucket === b);
const band = (p: number) => (p < 0.1 ? "5–10%" : p < 0.2 ? "10–20%" : p < 0.4 ? "20–40%" : "40%+");
const age = (h: number) => (h < 2 ? "1–2h" : h < 6 ? "2–6h" : h < 24 ? "6–24h" : h < 72 ? "1–3d" : h < 168 ? "3–7d" : "7–15d");

/** 90% range of a bucket's vault P&L when resampling whole tokens (their calls overlap in time, so calls aren't independent). */
function range(cs: Call[], extra = 0) {
  const per = new Map<string, { n: number; pnl: number }>();
  for (const c of cs) { const t = per.get(c.e.token) ?? per.set(c.e.token, { n: 0, pnl: 0 }).get(c.e.token)!; t.n++; t.pnl += pnlOf(c, extra); }
  const list = [...per.values()];
  if (list.length < 2) return "–";
  let r = 7;
  const rnd = () => ((r = (r * 1103515245 + 12345) % 2147483648) / 2147483648);
  const draws: number[] = [];
  for (let k = 0; k < 2000; k++) {
    let n = 0, pnl = 0;
    for (let j = 0; j < list.length; j++) { const t = list[Math.floor(rnd() * list.length)]; n += t.n; pnl += t.pnl; }
    draws.push(pnl / n);
  }
  draws.sort((a, b) => a - b);
  return `${signed(draws[100])} to ${signed(draws[1900])}`;
}

const tokensIn = (b: Bucket) => new Set(entries.filter((e) => e.bucket === b).map((e) => e.token)).size;
out.push(
  `# Young-token report`,
  "",
  `${launches.length} launches sampled, ${usable} with candles, ${fromBirth} with candles from their first pool's start (needed for the 1–24h bucket). ` +
    `Walk-forward over ${weeks} week${weeks === 1 ? "" : "s"}: tables built from settled calls only (the 30-day seed plus these launches), each pricing the week after it. ` +
    `${priced} call opportunities (token × hour × direction × deadline) could be priced and ${unpriced} couldn't. Callers spread targets evenly over the slider: ${calls.length} calls.`,
  "",
  `Tokens in each bucket: 1–24h ${tokensIn("1-24h")}, 1–15d ${tokensIn("1-15d")}. The launches are the ones the keeper listed (some liquidity) and the 30-day download saw, ` +
    "dead ones included; launches that never reached the listing floor are missing. A token that stopped trading is held at its last price.",
  "",
  `Current rules: edge ${pct(RULES.edge)}, young tokens +${pct(RULES.youngEdge)} (+${pct(RULES.thinEdge)} more from a coarser bucket), ` +
    `young calls from ${RULES.youngMinBars / 12}h of history, one young call pays at most ${RULES.youngPayoutBps / 100}% of the vault.`,
  "",
);
table(["bucket", ...H, "90% range (resampling tokens)"], BUCKETS.map((b) => [NAME[b], ...stats(of(b)), range(of(b))]));

out.push("## By direction", "");
table(["bucket", "direction", ...H], BUCKETS.flatMap((b) => (["up", "down"] as Dir[]).map((d) => [b, d, ...stats(of(b).filter((c) => c.e.dir === d))])));
out.push("## By age when called", "");
table(["age", ...H], ["1–2h", "2–6h", "6–24h", "1–3d", "3–7d", "7–15d"].map((a) => [a, ...stats(calls.filter((c) => age(c.e.ageHours) === a))]));
out.push("## By deadline", "");
table(["bucket", "deadline", ...H], BUCKETS.flatMap((b) => DEADLINES.map((h) => [b, `${h}h`, ...stats(of(b).filter((c) => c.e.hours === h))])).filter((r) => r[2] !== 0));
out.push("## By shown chance", "");
table(["bucket", "shown chance", ...H], BUCKETS.flatMap((b) => ["5–10%", "10–20%", "20–40%", "40%+"].map((s) => [b, s, ...stats(of(b).filter((c) => band(c.chance) === s))])).filter((r) => r[2] !== 0));
out.push("## 1–15 days, by market cap tier", "");
table(["tier", ...H], ["100k-1M", "1M-10M", "10M-100M", "100M+"].map((t) => [t, ...stats(of("1-15d").filter((c) => c.e.tier === t))]).filter((r) => r[1] !== 0));

// ---- Tuning: edge ----

out.push("## What-if: edge", "", "Vault P&L if each bucket's edge were changed by this much (the multiplier follows, still capped at 15×). Same calls, same outcomes: " +
  "in practice fewer people call at worse odds, which this doesn't model.", "");
const EXTRAS = [-0.1, -0.05, 0, 0.05, 0.1, 0.15];
table(["bucket", ...EXTRAS.map((x) => (x === 0 ? "as now" : `${x > 0 ? "+" : ""}${Math.round(100 * x)}%`)), "90% range at +5%"],
  BUCKETS.map((b) => [NAME[b], ...EXTRAS.map((x) => (of(b).length ? signed(of(b).reduce((a, c) => a + pnlOf(c, x), 0) / of(b).length) : "")), range(of(b), 0.05)]));
table(["bucket", "direction", ...EXTRAS.map((x) => (x === 0 ? "as now" : `${x > 0 ? "+" : ""}${Math.round(100 * x)}%`))],
  BUCKETS.flatMap((b) => (["up", "down"] as Dir[]).map((d) => {
    const cs = of(b).filter((c) => c.e.dir === d);
    return [b, d, ...EXTRAS.map((x) => (cs.length ? signed(cs.reduce((a, c) => a + pnlOf(c, x), 0) / cs.length) : ""))];
  })));

// ---- Tuning: caps ----

/**
 * A 100 SOL vault that takes only one bucket's calls: one caller per priced opportunity, at a random point on the slider,
 * wanting 0.5 SOL at risk. One call pays at most `capPct` of the vault; open payouts are held to 5% per token and 30% in
 * all, and a token's calls to 3% a day (mainnet defaults). Calls settle at their deadline (the candles don't say when a hit
 * happened, which frees room sooner in real life).
 */
function vault(b: Bucket, capPct: number) {
  let seed = 11;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const one = new Map<Entry, Call>();
  for (const c of of(b)) if (!one.has(c.e) || rand() < 1 / SPREAD) one.set(c.e, c);
  const bets = [...one.values()].sort((x, y) => x.e.open - y.e.open);
  let v = 100, high = 100, low = 100, drawdown = 0, staked = 0, paid = 0, taken = 0, worst = 0;
  const open: { close: number; token: string; pay: number; hit: boolean }[] = [];
  const daily = new Map<string, number>();
  const settle = (until: number) => {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].close > until) continue;
      if (open[i].hit) { v -= open[i].pay; paid += open[i].pay; }
      open.splice(i, 1);
    }
    high = Math.max(high, v); low = Math.min(low, v); drawdown = Math.max(drawdown, 1 - v / high);
  };
  for (const c of bets) {
    settle(c.e.open);
    const day = `${c.e.token}|${Math.floor(c.e.open / DAY)}`;
    const liability = open.reduce((a, o) => a + o.pay, 0);
    const onToken = open.filter((o) => o.token === c.e.token).reduce((a, o) => a + o.pay, 0);
    const room = Math.min((capPct / 100) * v, 0.05 * v - onToken, 0.3 * v - liability, 0.03 * v - (daily.get(day) ?? 0));
    const R = Math.min(0.5, room / c.M);
    if (R < 0.01) continue;
    taken++;
    v += R; staked += R;
    daily.set(day, (daily.get(day) ?? 0) + R * c.M);
    if (c.hit) worst = Math.max(worst, R * c.M);
    open.push({ close: c.e.settle, token: c.e.token, pay: R * c.M, hit: c.hit });
  }
  settle(Infinity);
  return [`${capPct}%`, taken, staked.toFixed(1), paid.toFixed(1), v.toFixed(1), staked ? signed((v - 100) / staked) : "", low.toFixed(1), pct(drawdown), worst.toFixed(2)];
}
out.push("## What-if: per-call payout cap", "", "A 100 SOL vault taking only that bucket's calls; see the comment in young.ts for the assumptions.", "");
const V = ["cap per call", "calls taken", "SOL at risk in", "SOL paid", "vault ends", "P&L on SOL at risk", "lowest", "largest drawdown", "largest payout"];
out.push(`**${NAME["1-24h"]}**`, "");
table(V, [0.1, 0.25, 0.5, 1].map((cap) => vault("1-24h", cap)));
out.push(`**${NAME["1-15d"]}**`, "");
table(V, [0.5, 1, 2].map((cap) => vault("1-15d", cap)));

// ---- The keeper's own logs ----

if (process.env.KEEPER_DB) {
  const k = new DatabaseSync(process.env.KEEPER_DB, { readOnly: true });
  const hasView = !!k.prepare("SELECT 1 FROM sqlite_master WHERE name = 'launch_results'").get();
  const source = hasView ? "launch_results" : "(SELECT *, '1-24h' AS age_bucket FROM call_results WHERE tier = 'young')";
  const rows = k.prepare(`SELECT age_bucket AS bucket, side, count(*) AS calls, avg(chance_bps) / 1e4 AS shown, avg(status = 'hit') AS actual,
      sum(CASE WHEN status = 'hit' THEN CAST(at_risk AS INTEGER) - CAST(paid AS INTEGER) ELSE CAST(at_risk AS INTEGER) END) * 1.0 / sum(CAST(at_risk AS INTEGER)) AS pnl
    FROM ${source} WHERE status IN ('hit', 'miss') GROUP BY bucket, side ORDER BY bucket, side DESC`).all() as { bucket: string; side: string; calls: number; shown: number; actual: number; pnl: number }[];
  const quotes = k.prepare(hasView ? "SELECT age_bucket AS bucket, count(*) AS n FROM launch_quotes GROUP BY bucket" : "SELECT '1-24h' AS bucket, count(*) AS n FROM quote_log WHERE tier = 'young'").all() as { bucket: string; n: number }[];
  out.push("## The keeper's own calls on new launches", "", `From ${process.env.KEEPER_DB}. Quotes logged: ${quotes.map((q) => `${q.bucket} ${q.n}`).join(", ") || "none"}.` +
    (hasView ? "" : " This keeper predates age logging, so only young-bucket calls are known."), "");
  table(["bucket", "direction", "calls", "shown", "actual", "vault P&L"], rows.map((r) => [r.bucket, r.side, r.calls, pct(r.shown), pct(r.actual), signed(r.pnl)]));
}

writeFileSync(here("report-young.md"), out.join("\n"));
console.log(out.join("\n"));
