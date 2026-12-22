// Backtests the "call your shot" odds model on the candles in backtest/cache.db. Run fetch.ts first.
// Every hour, for every token that passes the market cap filter, it prices calls both ways, for every deadline and four
// targets from the tier's minimum outwards, and settles them on what the price actually did.
import { DatabaseSync } from "node:sqlite";
import { writeFileSync } from "node:fs";

const EDGE = Number(process.env.EDGE ?? 0.1);
const P_MIN = 0.02, P_MAX = 0.9, M_CAP = 50;
const DEADLINES = [1, 2, 4, 6, 12, 24];
/** Targets as multiples of the tier's minimum distance, in log terms. */
const REACH = [1, 1.5, 2, 3];
const RAW = [0.001, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.4, 1.01];
const BAR = 300; // 5 minutes
const TIERS: Record<string, { up: number; down: number }> = {
  "100k-1M": { up: 2, down: 0.5 }, "1M-10M": { up: 1.5, down: 0.67 }, "10M-100M": { up: 1.25, down: 0.8 }, "100M+": { up: 1.1, down: 0.91 },
};
const tierOf = (mcap: number) => (mcap >= 1e8 ? "100M+" : mcap >= 1e7 ? "10M-100M" : mcap >= 1e6 ? "1M-10M" : "100k-1M");

/** Standard normal CDF (Abramowitz and Stegun 7.1.26, error under 1e-7). */
function Phi(x: number) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}
const quantile = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

const db = new DatabaseSync(new URL("./cache.db", import.meta.url).pathname, { readOnly: true });
const series = (db.prepare("SELECT DISTINCT series FROM candles").all() as { series: string }[]).map((r) => r.series);
const tokens = new Map((db.prepare("SELECT pool, symbol, supply FROM tokens WHERE tier IS NOT NULL").all() as { pool: string; symbol: string; supply: number }[]).map((t) => [`pool:${t.pool}`, t]));
const end = (db.prepare("SELECT max(ts) AS t FROM candles").get() as { t: number }).t;

type Cell = { n: number; p: number; hits: number; pnl: number; tokens: Set<string> };
const cells = new Map<string, Cell>();
const add = (key: string, name: string, p: number, hit: boolean, M: number) => {
  const c = cells.get(key) ?? { n: 0, p: 0, hits: 0, pnl: 0, tokens: new Set() };
  c.n++; c.p += p; c.hits += +hit; c.pnl += hit ? -(M - 1) : 1; c.tokens.add(name);
  cells.set(key, c);
};
const sigmas = new Map<string, number[]>();
const daily = new Map<number, number>();
type Bet = { open: number; close: number; token: string; M: number; hit: boolean; p: number };
const bets: Bet[] = [];
/** Every call's distance in σ√T units and whether it hit, by tier, to fit a σ multiplier. */
const fit = new Map<string, { z: number[]; hit: boolean[]; key: string[] }>();
let refunds = 0, collapses = 0, clampedLow = 0, clampedHigh = 0, capped = 0, total = 0;

for (const s of series) {
  const major = s.startsWith("major:");
  const info = tokens.get(s);
  if (!major && !info) continue;
  const name = major ? s.slice(6) : info!.symbol;
  const rows = db.prepare("SELECT ts, o, h, l, c FROM candles WHERE series = ? ORDER BY ts").all(s) as { ts: number; o: number; h: number; l: number; c: number }[];
  if (rows.length < 300) continue;
  // A 5-minute grid. No candle means no trades, so the price holds.
  const start = rows[0].ts, lastTs = rows.at(-1)!.ts;
  const n = (lastTs - start) / BAR + 1;
  const close = new Float64Array(n), twap = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const ts = start + i * BAR;
    if (j < rows.length && rows[j].ts === ts) { const r = rows[j++]; close[i] = r.c; twap[i] = (r.o + r.h + r.l + r.c) / 4; }
    else { close[i] = close[i - 1]; twap[i] = close[i - 1]; }
  }
  // Its data stopped: no trades in the last 6 hours of the whole data set.
  const stopped = !major && lastTs < end - 6 * 3600;
  const ret = new Float64Array(n);
  for (let i = 1; i < n; i++) ret[i] = Math.log(close[i] / close[i - 1]);

  for (let t = 288; t < n; t += 12) {
    const p0 = twap[t];
    const mcap = major ? Infinity : p0 * info!.supply;
    if (!(p0 > 0) || mcap < 1e5) continue;
    const tier = major ? "100M+" : tierOf(mcap);
    let sum = 0, sq = 0;
    for (let i = t - 287; i <= t; i++) { sum += ret[i]; sq += ret[i] * ret[i]; }
    const sigma = Math.sqrt(Math.max(0, sq / 288 - (sum / 288) ** 2)) * Math.sqrt(12);
    if (!(sigma > 0)) continue;
    (sigmas.get(tier) ?? sigmas.set(tier, []).get(tier)!).push(sigma);
    const prior = Math.log(twap[t] / twap[t - 12]);
    const day = Math.floor((start + t * BAR) / 86400);

    for (const dir of ["up", "down"] as const) {
      const min = dir === "up" ? Math.log(TIERS[tier].up) : -Math.log(TIERS[tier].down);
      for (const T of DEADLINES) {
        const last = t + 12 * T;
        if (start + last * BAR > end) continue; // not over yet
        for (const reach of REACH) {
          const d = min * reach;
          const K = dir === "up" ? p0 * Math.exp(d) : p0 * Math.exp(-d);
          const raw = 2 * Phi(-d / (sigma * Math.sqrt(T)));
          const p = Math.min(P_MAX, Math.max(P_MIN, raw));
          const M = Math.min((1 - EDGE) / p, M_CAP);
          total++; clampedLow += +(raw < P_MIN); clampedHigh += +(raw > P_MAX); capped += +((1 - EDGE) / p > M_CAP);
          // Hits count from 15 minutes after the call.
          let hit = false, at = last;
          for (let i = t + 3; i <= Math.min(last, n - 1) && !hit; i++) { hit = dir === "up" ? twap[i] >= K : twap[i] <= K; at = i; }
          if (!hit && last > n - 1) {
            // The data ran out before the deadline.
            if (stopped && close[n - 1] <= p0 * 0.1) { collapses++; hit = dir === "down"; }
            else { refunds++; continue; }
          }
          add(`${tier}|${dir}|${T}h|${reach}`, name, p, hit, M);
          const f = fit.get(tier) ?? fit.set(tier, { z: [], hit: [], key: [] }).get(tier)!;
          f.z.push(d / (sigma * Math.sqrt(T))); f.hit.push(hit); f.key.push(`${dir}|${T}`);
          add(`calib|${[0.05, 0.1, 0.2, 0.4, 1].find((b) => p < b)}`, name, p, hit, M);
          add(`raw|${RAW.find((b) => raw < b)}`, name, raw, hit, M);
          if (reach === 1 || reach === 2) bets.push({ open: start + t * BAR, close: start + Math.min(at, last) * BAR, token: name, M, hit, p });
          if (dir === "up" ? prior > 0.2 : prior < -0.2) add(`chase|${dir}|${tier}`, name, p, hit, M);
          if (reach === 1) daily.set(day, (daily.get(day) ?? 0) + (hit ? -(M - 1) : 1));
        }
      }
    }
  }
}

// Report.
const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
const row = (c: Cell) => [c.n, c.tokens.size, pct(c.p / c.n), pct(c.hits / c.n), `${(c.pnl / c.n >= 0 ? "+" : "")}${(100 * c.pnl / c.n).toFixed(1)}%`];
const out: string[] = [];
const table = (head: string[], body: (string | number)[][]) => {
  out.push(`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...body.map((r) => `| ${r.join(" | ")} |`), "");
};
const all = [...cells.entries()].filter(([k]) => !/^(calib|chase|raw)\|/.test(k));
const sum = (pred: (k: string) => boolean) => all.filter(([k]) => pred(k)).reduce((a, [, c]) => ({ n: a.n + c.n, p: a.p + c.p, hits: a.hits + c.hits, pnl: a.pnl + c.pnl, tokens: new Set([...a.tokens, ...c.tokens]) }), { n: 0, p: 0, hits: 0, pnl: 0, tokens: new Set<string>() } as Cell);
out.push(`Edge ${EDGE * 100}%. ${total} simulated calls, ${refunds} refunded (data ran out without a collapse), ${collapses} settled by the collapse rule. p clamped to 2%: ${pct(clampedLow / total)}, to 90%: ${pct(clampedHigh / total)}; M capped at 50: ${pct(capped / total)}.`, "");
out.push("Vault P&L is per unit of at-risk: +1 on a miss, -(M-1) on a hit. With a fair model it averages +10%.", "");
const H = ["calls", "tokens", "predicted", "actual", "vault P&L"];
table(["tier", ...H], Object.keys(TIERS).map((t) => [t, ...row(sum((k) => k.startsWith(`${t}|`)))]));
table(["tier", "direction", ...H], Object.keys(TIERS).flatMap((t) => ["up", "down"].map((d) => [t, d, ...row(sum((k) => k.startsWith(`${t}|${d}|`)))])));
table(["deadline", ...H], DEADLINES.map((T) => [`${T}h`, ...row(sum((k) => k.split("|")[2] === `${T}h`))]));
table(["target (× tier minimum distance)", ...H], REACH.map((r) => [r, ...row(sum((k) => k.endsWith(`|${r}`)))]));
table(["predicted p", ...H], [0.05, 0.1, 0.2, 0.4, 1].map((b, i) => [`${[0.02, 0.05, 0.1, 0.2, 0.4][i]}–${b === 1 ? 0.9 : b}`, ...row(cells.get(`calib|${b}`) ?? { n: 0, p: 0, hits: 0, pnl: 0, tokens: new Set() })]));
table(["model p before the clamp", "calls", "tokens", "model p", "actual"], RAW.map((b, i) => {
  const c = cells.get(`raw|${b}`);
  return c ? [`${i ? RAW[i - 1] : 0}–${Math.min(b, 1)}`, c.n, c.tokens.size, pct(c.p / c.n), pct(c.hits / c.n)] : null;
}).filter(Boolean) as (string | number)[][]);
table(["calls after a move of more than 20% in the hour before, same way", "tier", ...H], ["up", "down"].flatMap((d) => Object.keys(TIERS).map((t) => cells.get(`chase|${d}|${t}`)).map((c, i) => c ? [d, Object.keys(TIERS)[i], ...row(c)] : null).filter(Boolean) as (string | number)[][]));
table(["tier", "σ per hour p10", "p50", "p90"], [...sigmas].map(([t, xs]) => [t, pct(quantile(xs, 0.1)), pct(quantile(xs, 0.5)), pct(quantile(xs, 0.9))]));
const days = [...daily.values()];
out.push(`Daily vault P&L, one call per token, hour, direction and deadline at the minimum target, in units of at-risk: total ${days.reduce((a, b) => a + b, 0).toFixed(0)}, worst day ${Math.min(...days).toFixed(0)}, best ${Math.max(...days).toFixed(0)}, losing days ${days.filter((x) => x < 0).length} of ${days.length}.`, "");
// The σ multiplier k per tier that makes the predicted chance match the hit rate over the calls that would be offered
// (p between 2% and 90% once k is applied), and how the vault does with it. Calls below 2% are refused, not priced at 2%.
const fitRows: (string | number)[][] = [];
for (const [tier, f] of fit) {
  const at = (k: number) => {
    let n = 0, pSum = 0, hits = 0, pnl = 0;
    f.z.forEach((z, i) => {
      const p = 2 * Phi(-z / k);
      if (p < P_MIN || p > P_MAX) return;
      const M = Math.min((1 - EDGE) / p, M_CAP);
      n++; pSum += p; hits += +f.hit[i]; pnl += f.hit[i] ? -(M - 1) : 1;
    });
    return { n, pSum, hits, pnl };
  };
  // k1 matches the average chance; k2 makes the vault's P&L come out at the edge.
  const search = (score: (r: ReturnType<typeof at>) => number) => {
    let best = 1, err = Infinity;
    for (let k = 0.2; k <= 1.5001; k += 0.02) {
      const r = at(k);
      if (r.n < 200) continue;
      const e = score(r);
      if (e < err) { err = e; best = k; }
    }
    return best;
  };
  const k1 = search((r) => Math.abs(Math.log((r.hits + 0.5) / r.pSum)));
  const k2 = search((r) => Math.abs(r.pnl / r.n - EDGE));
  const cols = (k: number) => { const r = at(k); return [k.toFixed(2), r.n, pct(r.pSum / r.n), pct(r.hits / r.n), `${(100 * r.pnl / r.n).toFixed(1)}%`]; };
  fitRows.push([tier, ...cols(1), ...cols(k1), ...cols(k2)]);
}
const fh = ["k", "offered", "predicted", "actual", "vault P&L"];
table(["tier", ...fh, ...fh, ...fh], fitRows);

// A 100 SOL vault through time. Every hour, for every token, deadline and direction, someone calls at the minimum target
// and at twice its distance, wanting STAKE_RISK SOL at risk. The vault's limits cut or refuse each call: payout per call
// at most 1% of the vault, open payouts per token at most 5%, all open payouts at most 30%. Payout here means R x M.
// The pump-cost limit needs historical liquidity, which the data doesn't have, so it isn't applied.
const WANT = Number(process.env.STAKE_RISK ?? 0.5);
let vault = 100, low = 100, staked = 0, paid = 0, refused = 0, cut = 0;
const open: { close: number; token: string; R: number; M: number; hit: boolean }[] = [];
const curve = new Map<number, number>();
// Calls made in the same hour arrive in a random order (fixed seed), so the limits don't always favour one kind.
let seed = 7;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const order = new Map(bets.map((b) => [b, rand()]));
bets.sort((a, b) => a.open - b.open || order.get(a)! - order.get(b)!);
for (const b of bets) {
  for (let i = open.length - 1; i >= 0; i--) {
    const o = open[i];
    if (o.close > b.open) continue;
    if (o.hit) { vault -= o.R * o.M; paid += o.R * o.M; }
    open.splice(i, 1);
  }
  low = Math.min(low, vault);
  const liability = open.reduce((a, o) => a + o.R * o.M, 0);
  const onToken = open.filter((o) => o.token === b.token).reduce((a, o) => a + o.R * o.M, 0);
  const room = Math.min(0.01 * vault, 0.05 * vault - onToken, 0.3 * vault - liability);
  const R = Math.min(WANT, room / b.M);
  if (R < 0.01) { refused++; continue; }
  if (R < WANT) cut++;
  vault += R; staked += R;
  open.push({ close: b.close, token: b.token, R, M: b.M, hit: b.hit });
  curve.set(Math.floor(b.open / 86400), vault);
}
for (const o of open) if (o.hit) { vault -= o.R * o.M; paid += o.R * o.M; }
out.push(`100 SOL vault, callers wanting ${WANT} SOL at risk on every token, hour, direction and deadline, at the minimum target and twice its distance: ${bets.length - refused} calls taken (${cut} cut down by the limits, ${refused} refused), ${staked.toFixed(0)} SOL at risk in, ${paid.toFixed(0)} SOL paid out, vault ends at ${vault.toFixed(1)} SOL, lowest ${low.toFixed(1)} SOL.`, "");
out.push(`Vault balance at the end of each day: ${[...curve.values()].map((v) => v.toFixed(0)).join(", ")}`, "");
out.push("Full grid (tier, direction, deadline, target):", "");
table(["tier", "dir", "deadline", "target", ...H], all.sort(([a], [b]) => a.localeCompare(b)).map(([k, c]) => [...k.split("|"), ...row(c)]));
writeFileSync(new URL(`./report-edge${EDGE * 100}.md`, import.meta.url).pathname, out.join("\n"));
console.log(out.slice(0, 60).join("\n"));
