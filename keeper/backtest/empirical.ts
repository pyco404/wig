// Backtests the empirical odds in src/odds.ts, walk-forward: the first table is built from the first 14 days, then it's
// rebuilt every 7 days from the calls that had settled by then, and each week is priced only with tables built before
// it. Callers spread their targets evenly over the slider's range. Run fetch.ts first.
import { DatabaseSync } from "node:sqlite";
import { writeFileSync } from "node:fs";
import { DEADLINES, RULES, TIERS, moves, buildTable, quote, sigmaOf, tierOf, zRange, type Dir, type Outcome, type Table, type Tier } from "../src/odds.ts";

const BAR = 300, DAY = 86400;
if (process.env.DRIFT_WEIGHT) RULES.driftWeight = Number(process.env.DRIFT_WEIGHT);
if (process.env.MAJORS_UP_EDGE) RULES.majorsUpEdge = Number(process.env.MAJORS_UP_EDGE);
const db = new DatabaseSync(new URL("./cache.db", import.meta.url).pathname, { readOnly: true });
const MAJOR_SERIES = new Set(["major:SOL", "major:cbBTC", "major:WETH"]);
const tokens = new Map((db.prepare("SELECT pool, symbol, supply FROM tokens WHERE tier IS NOT NULL").all() as { pool: string; symbol: string; supply: number }[]).map((t) => [`pool:${t.pool}`, t]));
const series = (db.prepare("SELECT DISTINCT series FROM candles").all() as { series: string }[]).map((r) => r.series);
const end = (db.prepare("SELECT max(ts) AS t FROM candles").get() as { t: number }).t;
const begin = end - 30 * DAY;

/** A possible call: opened at `open`, settling at `settle`, with how far the price went its way. */
/** `shift` is the majors' trend term in σ√T: a target z (net of trend) is z + shift from the entry price. */
type Entry = Outcome & { open: number; settle: number; hitAt: (z: number) => number; prior: number; shift: number };
const entries: Entry[] = [];
let refunds = 0, collapses = 0;

for (const s of series) {
  const major = MAJOR_SERIES.has(s);
  const info = tokens.get(s);
  if (!major && !info) continue;
  const name = major ? s.slice(6) : info!.symbol;
  const rows = db.prepare("SELECT ts, o, h, l, c FROM candles WHERE series = ? AND ts >= ? ORDER BY ts").all(s, begin) as { ts: number; o: number; h: number; l: number; c: number }[];
  if (rows.length < 100) continue;
  const start = rows[0].ts, n = (rows.at(-1)!.ts - start) / BAR + 1;
  const close = new Float64Array(n), twap = new Float64Array(n), ret = new Float64Array(n);
  for (let i = 0, j = 0; i < n; i++) {
    if (j < rows.length && rows[j].ts === start + i * BAR) { const r = rows[j++]; close[i] = r.c; twap[i] = (r.o + r.h + r.l + r.c) / 4; }
    else { close[i] = close[i - 1]; twap[i] = close[i - 1]; }
    // The keeper measures σ from its 5-minute TWAP bars; SIGMA_FROM=close measures it from candle closes.
    if (i) ret[i] = process.env.SIGMA_FROM === "close" ? Math.log(close[i] / close[i - 1]) : Math.log(twap[i] / twap[i - 1]);
  }
  const stopped = !major && rows.at(-1)!.ts < end - 6 * 3600;

  for (let t = RULES.sigmaBars; t < n; t += 12) {
    const p0 = twap[t];
    const mcap = major ? Infinity : p0 * info!.supply;
    if (!(p0 > 0) || mcap < 1e5) continue;
    const sigma = sigmaOf(ret.subarray(t - RULES.sigmaBars + 1, t + 1));
    if (!(sigma >= RULES.minSigma)) continue;
    if (t >= 288 && !moves(twap.subarray(t - 287, t + 1))) continue;
    const tier: Tier = tierOf(mcap, major);
    const back = (RULES.driftHours * 3600) / BAR;
    if (major && t < back) continue;
    const drift = major ? Math.log(p0 / twap[t - back]) : 0;
    const open = start + t * BAR;
    const prior = t >= 12 ? Math.log(p0 / twap[t - 12]) : 0;
    for (const hours of DEADLINES) {
      const last = t + 12 * hours;
      if (open + hours * 3600 > end) continue;
      const scale = sigma * Math.sqrt(hours);
      // Running best excursion each way, counted from 15 minutes after the call.
      const path: { up: number; down: number; i: number }[] = [];
      let up = -Infinity, down = -Infinity;
      for (let i = t + 3; i <= Math.min(last, n - 1); i++) {
        const x = Math.log(twap[i] / p0) / scale;
        if (x > up || -x > down) { up = Math.max(up, x); down = Math.max(down, -x); path.push({ up, down, i }); }
      }
      let collapsed = false;
      if (last > n - 1) {
        if (stopped && close[n - 1] <= p0 * 0.1) { collapsed = true; collapses++; }
        else { refunds++; continue; }
      }
      for (const dir of ["up", "down"] as Dir[]) {
        const shift = ((dir === "up" ? 1 : -1) * RULES.driftWeight * drift * hours) / RULES.driftHours / scale;
        const reach = (dir === "down" && collapsed ? Infinity : dir === "up" ? up : down) - shift;
        /** When a target z away (net of trend) would have hit, or Infinity. */
        const hitAt = (zNet: number) => {
          const z = zNet + shift;
          const hit = path.find((p) => (dir === "up" ? p.up : p.down) >= z);
          return hit ? start + hit.i * BAR : dir === "down" && collapsed ? start + (n - 1) * BAR : Infinity;
        };
        entries.push({ tier, dir, hours, token: name, reach, open, settle: open + hours * 3600, hitAt, prior, shift });
      }
    }
  }
}
entries.sort((a, b) => a.open - b.open);

// Walk forward.
type Call = { e: Entry; z: number; chance: number; M: number; thin: boolean; hit: boolean; week: number };
const calls: Call[] = [];
let unpriced = 0, priced = 0;
const SPREAD = 6;
const tables: Table[] = [];
for (let week = 0, from = begin + 14 * DAY; from < end; week++, from += 7 * DAY) {
  const table = buildTable(entries.filter((e) => e.settle <= from), from);
  tables.push(table);
  for (const e of entries) {
    if (e.open < from || e.open >= from + 7 * DAY) continue;
    const range = zRange(table, e.tier, e.dir, e.hours);
    if (!range) { unpriced++; continue; }
    priced++;
    for (let k = 0; k < SPREAD; k++) {
      const z = range[0] + ((k + 0.5) / SPREAD) * (range[1] - range[0]);
      if (z + e.shift < RULES.minZ) continue; // the target itself must be at least 0.5σ√T away
      const q = quote(table, e.tier, e.dir, e.hours, z)!;
      calls.push({ e, z, chance: q.chance, M: q.multiplier, thin: q.thin, hit: e.reach >= z, week });
    }
  }
}

// Report.
const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
const out: string[] = [];
const table = (head: string[], body: (string | number)[][]) => out.push(`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...body.map((r) => `| ${r.join(" | ")} |`), "");
const stats = (cs: Call[]) => {
  const tok = new Set(cs.map((c) => c.e.token)).size;
  const shown = cs.reduce((a, c) => a + c.chance, 0) / cs.length, actual = cs.filter((c) => c.hit).length / cs.length;
  const pnl = cs.reduce((a, c) => a + (c.hit ? -(c.M - 1) : 1), 0) / cs.length;
  return cs.length ? [cs.length, tok, pct(shown), pct(actual), `${pnl >= 0 ? "+" : ""}${(100 * pnl).toFixed(1)}%`] : [0, 0, "", "", ""];
};
const H = ["calls", "tokens", "shown", "actual", "vault P&L"];
const by = <K extends string | number>(f: (c: Call) => K, keys: K[], label: string, name = (k: K) => String(k)) =>
  table([label, ...H], keys.map((k) => [name(k), ...stats(calls.filter((c) => f(c) === k))]));
const band = (p: number) => (p < 0.1 ? "5–10%" : p < 0.2 ? "10–20%" : p < 0.4 ? "20–40%" : "40%+");

out.push(`Walk-forward on ${new Set(entries.map((e) => e.token)).size} tokens: tables built at day 14, 21 and 28 from settled calls only, each pricing the week after it. ` +
  `${priced} call opportunities (token × hour × direction × deadline) could be priced, ${unpriced} couldn't (no part of the slider at a chance of 5% or more, or not enough data). ` +
  `Callers spread targets evenly over the slider: ${calls.length} calls. ${refunds} refunded for missing data, ${collapses} settled by the collapse rule.`, "");
table(["", ...H], [["all", ...stats(calls)]]);
{
  // How sure: resample whole tokens (their calls overlap in time, so single calls aren't independent).
  const perToken = new Map<string, { n: number; pnl: number }>();
  for (const c of calls) { const t = perToken.get(c.e.token) ?? perToken.set(c.e.token, { n: 0, pnl: 0 }).get(c.e.token)!; t.n++; t.pnl += c.hit ? -(c.M - 1) : 1; }
  const list = [...perToken.values()];
  let r = 5;
  const rnd = () => ((r = (r * 1103515245 + 12345) % 2147483648) / 2147483648);
  const draws: number[] = [];
  for (let k = 0; k < 2000; k++) {
    let n = 0, pnl = 0;
    for (let j = 0; j < list.length; j++) { const t = list[Math.floor(rnd() * list.length)]; n += t.n; pnl += t.pnl; }
    draws.push(pnl / n);
  }
  draws.sort((a, b) => a - b);
  out.push(`Vault P&L, 90% range when resampling tokens: ${pct(draws[100])} to ${pct(draws[1900])}.`, "");
}
out.push(`Share of calls shown a 10–40% chance: ${pct(calls.filter((c) => c.chance >= 0.1 && c.chance < 0.4).length / calls.length)}. Multiplier capped at 15×: ${pct(calls.filter((c) => c.M >= RULES.maxMultiplier - 1e-9).length / calls.length)}. From a coarser bucket (+5% edge): ${pct(calls.filter((c) => c.thin).length / calls.length)}.`, "");
by((c) => band(c.chance), ["5–10%", "10–20%", "20–40%", "40%+"], "shown chance");
by((c) => c.e.tier, [...TIERS], "tier");
table(["tier", "direction", ...H], [...TIERS].flatMap((t) => ["up", "down"].map((d) => [t, d, ...stats(calls.filter((c) => c.e.tier === t && c.e.dir === d))])));
by((c) => c.e.hours, [...DEADLINES], "deadline", (h) => `${h}h`);
by((c) => (c.z < 1 ? "0.5–1" : c.z < 1.5 ? "1–1.5" : c.z < 2 ? "1.5–2" : c.z < 3 ? "2–3" : "3+"), ["0.5–1", "1–1.5", "1.5–2", "2–3", "3+"], "distance (σ√T)");
by((c) => (c.thin ? "coarser bucket, +5% edge" : "own bucket"), ["own bucket", "coarser bucket, +5% edge"], "table point");
by((c) => c.week, tables.map((_, i) => i), "week priced", (w) => `days ${14 + 7 * w}–${Math.min(30, 21 + 7 * w)}`);
if (process.env.BY_TOKEN) {
  const names = [...new Set(calls.filter((c) => c.e.tier === process.env.BY_TOKEN).map((c) => c.e.token))];
  table(["token", "direction", ...H], names.flatMap((t) => ["up", "down"].map((d) => [t, d, ...stats(calls.filter((c) => c.e.tier === process.env.BY_TOKEN && c.e.token === t && c.e.dir === d))])));
}
const chase = calls.filter((c) => (c.e.dir === "up" ? c.e.prior > 0.2 : c.e.prior < -0.2));
table(["calls right after a move of 20%+ the same way in the hour before", ...H], [["", ...stats(chase)]]);

// Full grid.
const grid: (string | number)[][] = [];
for (const t of TIERS) for (const d of ["up", "down"]) for (const h of DEADLINES) for (const b of ["5–10%", "10–20%", "20–40%", "40%+"]) {
  const cs = calls.filter((c) => c.e.tier === t && c.e.dir === d && c.e.hours === h && band(c.chance) === b);
  if (cs.length) grid.push([t, d, `${h}h`, b, ...stats(cs)]);
}

// A 100 SOL vault. Each priced opportunity gets one caller, at a random point on the slider, wanting 0.5 SOL at risk.
// Limits: payout (R × M) per call ≤ 1% of the vault, open payouts per token ≤ 5%, all open payouts ≤ 30%.
// The pump-cost limit needs pool reserves at the time, which the candles don't have, so it isn't applied here.
let seed = 11;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const one = new Map<Entry, Call>();
for (const c of calls) if (!one.has(c.e) || rand() < 1 / SPREAD) one.set(c.e, c);
const bets = [...one.values()].map((c) => ({ c, r: rand() })).sort((a, b) => a.c.e.open - b.c.e.open || a.r - b.r).map((x) => x.c);
let vault = 100, low = 100, high = 100, maxDrawdown = 0, staked = 0, paid = 0, refused = 0, cut = 0;
const open: { close: number; token: string; R: number; M: number; hit: boolean }[] = [];
const days: number[] = [];
const settle = (until: number) => {
  for (let i = open.length - 1; i >= 0; i--) {
    if (open[i].close > until) continue;
    if (open[i].hit) { vault -= open[i].R * open[i].M; paid += open[i].R * open[i].M; }
    open.splice(i, 1);
  }
  low = Math.min(low, vault); high = Math.max(high, vault); maxDrawdown = Math.max(maxDrawdown, 1 - vault / high);
};
for (const c of bets) {
  settle(c.e.open);
  const day = Math.floor((c.e.open - begin) / DAY);
  days[day] = vault;
  const liability = open.reduce((a, o) => a + o.R * o.M, 0);
  const onToken = open.filter((o) => o.token === c.e.token).reduce((a, o) => a + o.R * o.M, 0);
  const R = Math.min(0.5, Math.min(0.01 * vault, 0.05 * vault - onToken, 0.3 * vault - liability) / c.M);
  if (R < 0.01) { refused++; continue; }
  if (R < 0.5) cut++;
  vault += R; staked += R;
  const close = c.hit ? Math.min(c.e.hitAt(c.z), c.e.settle) : c.e.settle;
  open.push({ close, token: c.e.token, R, M: c.M, hit: c.hit });
}
settle(Infinity);
out.push(`100 SOL vault, one caller per priced opportunity at a random point on the slider, wanting 0.5 SOL at risk: ${bets.length - refused} calls taken (${cut} cut down by the limits, ${refused} refused), ` +
  `${staked.toFixed(0)} SOL at risk in, ${paid.toFixed(0)} SOL paid out, vault ends at ${vault.toFixed(1)} SOL (${pct((vault - 100) / staked)} of the SOL put at risk), lowest ${low.toFixed(1)}, largest drawdown ${pct(maxDrawdown)}.`, "");
out.push(`Vault balance at the start of each day from day 14: ${days.slice(14).filter((x) => x !== undefined).map((v) => v.toFixed(0)).join(", ")}`, "");
out.push("Full grid (tier, direction, deadline, shown chance):", "");
table(["tier", "dir", "deadline", "shown", ...H], grid);
writeFileSync(new URL("./report-empirical.md", import.meta.url).pathname, out.join("\n"));
console.log(out.join("\n").split("Full grid")[0]);
