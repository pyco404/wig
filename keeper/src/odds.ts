// Empirical odds for "call your shot". The chance of a call hitting is read from a table of past hit rates by
// tier, direction, deadline and distance to the target in σ units, where σ is the hourly volatility over the last 6h
// of 5-minute returns. The table is rebuilt weekly from settled outcomes.

export const DEADLINES = [1, 2, 4, 6, 12, 24] as const;
/** "young" pools every token with less than a day of price history, whatever its market cap. */
export const TIERS = ["100k-1M", "1M-10M", "10M-100M", "100M+", "majors", "young"] as const;
export type Tier = (typeof TIERS)[number];
export type Dir = "up" | "down";

export const RULES = {
  edge: 0.1,
  /** Added to the edge when a point comes from a coarser bucket. */
  thinEdge: 0.05,
  /** No quotes below this chance. */
  minChance: 0.05,
  maxMultiplier: 15,
  /** The closest target allowed, in σ√T. */
  minZ: 0.5,
  /** A table point needs this many calls and this many hits, the hits spread over this many tokens (majors: 2, as there are few). */
  minCalls: 200,
  minTokens: 5,
  minMajorTokens: 2,
  minHits: 10,
  /** Tokens that barely move (pegged or wrapped stable assets) aren't quoted: hourly σ below this. */
  minSigma: 0.001,
  /** ... and pegged tokens whose noise passes that: 24h high-to-low range below this. */
  minRange24h: 0.015,
  /** Majors' odds lean with their trend: the drift over this many hours, at this strength. */
  driftHours: 72,
  driftWeight: 1,
  /** Extra edge on majors Up, if the drift term is off. */
  majorsUpEdge: 0,
  /** σ is measured over this many 5-minute returns. */
  sigmaBars: 72,
  /** Tokens with less than a day of price history are quoted from 2 hours of it, with this much more edge. */
  youngEdge: 0.1,
  youngMinBars: 24,
  youngMaxBars: 288,
  /** ... and one call on them pays at most this share of the vault, in basis points. */
  youngPayoutBps: 25,
};

/** The distances, in σ√T, at which the table stores a hit rate. Chances in between are interpolated. */
export const Z_POINTS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 5, 6, 8];

export const tierOf = (mcap: number, major = false): Tier => (major ? "majors" : mcap >= 1e8 ? "100M+" : mcap >= 1e7 ? "10M-100M" : mcap >= 1e6 ? "1M-10M" : "100k-1M");

/** Hourly σ from 5-minute log returns. */
export function sigmaOf(returns: ArrayLike<number>): number {
  let sum = 0, sq = 0;
  for (let i = 0; i < returns.length; i++) { sum += returns[i]; sq += returns[i] ** 2; }
  const n = returns.length;
  return Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2)) * Math.sqrt(12);
}

/** Whether a token moves enough to quote, from its 5-minute prices over the last 24h. */
export function moves(prices24h: ArrayLike<number>): boolean {
  let lo = Infinity, hi = 0;
  for (let i = 0; i < prices24h.length; i++) { lo = Math.min(lo, prices24h[i]); hi = Math.max(hi, prices24h[i]); }
  return hi > 0 && (hi - lo) / ((hi + lo) / 2) >= RULES.minRange24h;
}

/**
 * How far a call's target is, in σ√T. For majors, net of the trend: `drift` is the log change over the last
 * RULES.driftHours, and the part of it that would carry the price towards the target over the call's hours is taken off.
 */
export function zOf(entry: number, target: number, sigma: number, hours: number, drift = 0) {
  const way = target >= entry ? 1 : -1;
  const lean = (way * RULES.driftWeight * drift * hours) / RULES.driftHours;
  return (Math.abs(Math.log(target / entry)) - lean) / (sigma * Math.sqrt(hours));
}

/** A settled call's history: the furthest the price went its way, from 15 minutes after the call to the deadline, in σ√T. */
export type Outcome = { tier: Tier; dir: Dir; hours: number; token: string; reach: number };

type Point = { calls: number; hits: number; tokens: number };
export type Table = { built: number; points: Record<string, Point[]> };

/** The buckets a point can come from, finest first. Young tokens only borrow from each other, and lend to nobody. */
const keys = (tier: Tier, dir: Dir, hours: number) =>
  tier === "young" ? [`young|${dir}|${hours}`, `young|*|${hours}`] : [`${tier}|${dir}|${hours}`, `${tier}|*|${hours}`, `*|*|${hours}`];

export function buildTable(outcomes: Iterable<Outcome>, built = Date.now()): Table {
  const groups = new Map<string, { reach: number[]; tokens: string[] }>();
  for (const o of outcomes) {
    for (const key of keys(o.tier, o.dir, o.hours)) {
      const g = groups.get(key) ?? groups.set(key, { reach: [], tokens: [] }).get(key)!;
      g.reach.push(o.reach); g.tokens.push(o.token);
    }
  }
  const points: Table["points"] = {};
  for (const [key, g] of groups) {
    points[key] = Z_POINTS.map((z) => {
      const tokens = new Set<string>();
      let hits = 0;
      g.reach.forEach((r, i) => { if (r >= z) { hits++; tokens.add(g.tokens[i]); } });
      return { calls: g.reach.length, hits, tokens: tokens.size };
    });
  }
  return { built, points };
}

const enough = (p: Point | undefined, tier: Tier) =>
  !!p && p.calls >= RULES.minCalls && p.tokens >= (tier === "majors" ? RULES.minMajorTokens : RULES.minTokens) && p.hits >= RULES.minHits;

/**
 * The chance curve for one tier, direction and deadline: one segment per interval between table points, each taking both
 * ends from the finest bucket with enough data at both. It ends at the first interval no bucket has enough data for.
 */
function curve(table: Table, tier: Tier, dir: Dir, hours: number) {
  const segments: { a: number; b: number; thin: boolean }[] = [];
  for (let i = 0; i < Z_POINTS.length - 1; i++) {
    let found = null;
    for (const [level, key] of keys(tier, dir, hours).entries()) {
      const a = table.points[key]?.[i], b = table.points[key]?.[i + 1];
      // The coarser buckets mix in other tiers, so their token count is held to the usual minimum.
      if (enough(a, level === 0 ? tier : "100M+") && enough(b, level === 0 ? tier : "100M+")) { found = { a: a!.hits / a!.calls, b: b!.hits / b!.calls, thin: level > 0 }; break; }
    }
    if (!found) break;
    segments.push(found);
  }
  return segments;
}

export type Quote = { chance: number; multiplier: number; edge: number; thin: boolean };

const chanceOn = (segments: ReturnType<typeof curve>, z: number) => {
  const i = Math.min(Z_POINTS.length - 2, Z_POINTS.findLastIndex((p) => p <= z));
  const s = segments[i];
  if (!s) return null;
  const f = (z - Z_POINTS[i]) / (Z_POINTS[i + 1] - Z_POINTS[i]);
  return { chance: Math.exp(Math.log(s.a) * (1 - f) + Math.log(s.b) * f), thin: s.thin };
};

/** The odds for a call z σ√T away, or null if it can't be offered: outside the slider's range, or σ too low. */
export function quote(table: Table, tier: Tier, dir: Dir, hours: number, z: number, sigma = 1): Quote | null {
  const range = zRange(table, tier, dir, hours, sigma);
  if (!range || !(z >= range[0] && z <= range[1])) return null;
  const c = chanceOn(curve(table, tier, dir, hours), z)!;
  const edge = RULES.edge + (c.thin ? RULES.thinEdge : 0) + (tier === "majors" && dir === "up" ? RULES.majorsUpEdge : 0) + (tier === "young" ? RULES.youngEdge : 0);
  return { chance: c.chance, multiplier: Math.min((1 - edge) / c.chance, RULES.maxMultiplier), edge, thin: c.thin };
}

/** The slider's range in σ√T: from the minimum to where the chance falls to 5%. Null if nothing can be offered. */
export function zRange(table: Table, tier: Tier, dir: Dir, hours: number, sigma = 1): [number, number] | null {
  if (!(sigma >= RULES.minSigma)) return null;
  const segments = curve(table, tier, dir, hours);
  const ok = (z: number) => { const c = chanceOn(segments, z); return !!c && c.chance >= RULES.minChance; };
  if (!ok(RULES.minZ)) return null;
  // Walk out segment by segment: the slider ends at the first point under 5%, or where the data ends.
  for (let i = Z_POINTS.indexOf(RULES.minZ); i < segments.length; i++) {
    if (segments[i].b >= RULES.minChance) continue;
    let lo = Math.max(RULES.minZ, Z_POINTS[i]), hi = Z_POINTS[i + 1];
    if (!ok(lo)) return [RULES.minZ, lo - 1e-9];
    for (let k = 0; k < 30; k++) { const mid = (lo + hi) / 2; if (ok(mid)) lo = mid; else hi = mid; }
    return [RULES.minZ, lo];
  }
  return [RULES.minZ, Z_POINTS[segments.length] - 1e-9];
}

/**
 * The quote-side amount it would take to push a constant-product pool's price from its current price to the target:
 * Q(√x − 1) to raise it by x, or the quote value of the tokens it takes to lower it by the same factor, Q(1/√x − 1).
 */
export function pumpCost(quoteReserve: number, entry: number, target: number) {
  const x = target / entry;
  return x >= 1 ? quoteReserve * (Math.sqrt(x) - 1) : quoteReserve * (1 / Math.sqrt(x) - 1);
}

const BARS_PER_HOUR = 12;

/**
 * What hourly calls on a token would have done, from its 5-minute bars (oldest first, NaN where unknown): for each
 * hour with enough history before it and a known price all the way to the deadline, how far the price went each way,
 * in σ√T, net of the majors' trend. `tierAt` gives the tier at a price, or null below the market cap filter.
 */
export function outcomesFrom(token: string, prices: Float64Array, endTs: number, tierAt: (price: number) => Tier | null): (Outcome & { open: number })[] {
  const out: (Outcome & { open: number })[] = [];
  const n = prices.length;
  const back = RULES.driftHours * BARS_PER_HOUR;
  const known = (from: number, to: number) => { for (let i = from; i <= to; i++) if (!(prices[i] > 0)) return false; return true; };
  // Calls open on the hour, so outcomes measured again later line up with the ones already stored.
  const barOfHour = (((endTs - (n - 1 - 288) * 300) / 300) % BARS_PER_HOUR + BARS_PER_HOUR) % BARS_PER_HOUR;
  const first = 288 + ((BARS_PER_HOUR - barOfHour) % BARS_PER_HOUR);
  for (let t = first; t < n; t += BARS_PER_HOUR) {
    const p0 = prices[t];
    const tier = p0 > 0 ? tierAt(p0) : null;
    if (!tier || !known(t - 288, t)) continue;
    const major = tier === "majors";
    if (major && (t < back || !(prices[t - back] > 0))) continue;
    const returns: number[] = [];
    for (let i = t - RULES.sigmaBars + 1; i <= t; i++) returns.push(Math.log(prices[i] / prices[i - 1]));
    const sigma = sigmaOf(returns);
    if (!(sigma >= RULES.minSigma) || !moves(prices.subarray(t - 287, t + 1))) continue;
    const drift = major ? Math.log(p0 / prices[t - back]) : 0;
    reachFrom(out, token, tier, prices, t, sigma, drift, endTs - (n - 1 - t) * 300);
  }
  return out;
}

/** The outcomes of calls on one bar: for each deadline with known prices all the way, how far the price went each way. */
function reachFrom(out: (Outcome & { open: number })[], token: string, tier: Tier, prices: Float64Array, t: number, sigma: number, drift: number, open: number) {
  const p0 = prices[t];
  for (const hours of DEADLINES) {
    const last = t + hours * BARS_PER_HOUR;
    if (last >= prices.length) continue;
    let known = true;
    for (let i = t; i <= last && known; i++) known = prices[i] > 0;
    if (!known) continue;
    const scale = sigma * Math.sqrt(hours);
    let up = -Infinity, down = -Infinity;
    // Hits count from 15 minutes after the call.
    for (let i = t + 3; i <= last; i++) {
      const x = Math.log(prices[i] / p0) / scale;
      up = Math.max(up, x);
      down = Math.max(down, -x);
    }
    for (const dir of ["up", "down"] as Dir[]) {
      const lean = ((dir === "up" ? 1 : -1) * RULES.driftWeight * drift * hours) / RULES.driftHours / scale;
      out.push({ tier, dir, hours, token, reach: (dir === "up" ? up : down) - lean, open });
    }
  }
}

/** Hourly σ and whether it moves enough, for a young token: from every bar it has, up to the usual 6 hours. */
export function youngSigma(since: Float64Array): number | null {
  const bars = since.length;
  if (bars < RULES.youngMinBars + 1) return null;
  const returns: number[] = [];
  for (let i = Math.max(1, bars - RULES.sigmaBars); i < bars; i++) if (since[i] > 0 && since[i - 1] > 0) returns.push(Math.log(since[i] / since[i - 1]));
  if (returns.length < Math.min(RULES.sigmaBars, bars - 1) * 0.8) return null;
  const sigma = sigmaOf(returns);
  return sigma >= RULES.minSigma && moves(since.filter((p) => p > 0)) ? sigma : null;
}

/**
 * What hourly calls on a token in its first day would have done, from its 5-minute bars (oldest first). `born` is the
 * index of its first bar. Calls open from 2 hours of history until it has a day, on the hour, and are pooled as "young".
 */
export function youngOutcomesFrom(token: string, prices: Float64Array, endTs: number, born: number, tierAt: (price: number) => Tier | null): (Outcome & { open: number })[] {
  const out: (Outcome & { open: number })[] = [];
  const n = prices.length;
  for (let t = born + RULES.youngMinBars; t < Math.min(n, born + RULES.youngMaxBars); t++) {
    const open = endTs - (n - 1 - t) * 300;
    if (open % 3600 !== 0 || !(prices[t] > 0) || !tierAt(prices[t])) continue;
    const since = prices.subarray(born, t + 1);
    if (since.some((p) => !(p > 0))) continue;
    const sigma = youngSigma(since);
    if (sigma === null) continue;
    reachFrom(out, token, "young", prices, t, sigma, 0, open);
  }
  return out;
}
