import { weeklyReport } from "../src/report";
import { verify, createPublicKey } from "node:crypto";
import { rmSync } from "node:fs";
import { Keypair } from "@solana/web3.js";
import { decodeQuote, MULTIPLIER_ONE, PRICE_SCALE } from "@wig/client";
import { describe, expect, it } from "vitest";
import { practicePayout } from "../src/accounts/service";
import { PriceHistory } from "../src/history";
import { buildTable, DEADLINES, type Outcome, type Tier, outcomesFrom, pumpCost, quote, RULES, type Table, youngOutcomesFrom, zOf, zRange } from "../src/odds";
import { OddsStore } from "../src/odds-store";
import { readSeed, SEED_FILE, seedIfEmpty, writeSeed } from "../src/odds-seed";
import { callRoom, type Market, oddsFor, payoutRoom, priceCall, pumpLimit, type Room, signQuote, targetAt, targetRange } from "../src/quotes";
import { changedMints, FundingFlags, screen } from "../src/screen";
import { collapseTime, DEFAULT_RULES, judge, longestGap } from "../src/settle";
import { SampleStore } from "../src/twap";

/** Outcomes whose reach falls off like a normal tail: P(reach ≥ z) ≈ 2(1 − Φ(z)), over `tokens` tokens. */
function outcomes(tier: Outcome["tier"], n = 4000, tokens = 20): Outcome[] {
  const out: Outcome[] = [];
  let seed = 1;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const hours of DEADLINES) for (const dir of ["up", "down"] as const) {
    for (let i = 0; i < n; i++) {
      const g = Math.sqrt(-2 * Math.log(rand())) * Math.cos(2 * Math.PI * rand());
      out.push({ tier, dir, hours, token: `t${i % tokens}`, reach: Math.abs(g) * 1.2 });
    }
  }
  return out;
}
const table = buildTable(outcomes("1M-10M"));

describe("odds table", () => {
  it("falls as the target gets further, and ends at a 5% chance", () => {
    const [lo, hi] = zRange(table, "1M-10M", "up", 4)!;
    expect(lo).toBe(RULES.minZ);
    const at = (z: number) => quote(table, "1M-10M", "up", 4, z)!;
    expect(at(1).chance).toBeLessThan(at(0.6).chance);
    expect(at(hi).chance).toBeCloseTo(RULES.minChance, 3);
    expect(quote(table, "1M-10M", "up", 4, hi + 0.01)).toBeNull();
    expect(quote(table, "1M-10M", "up", 4, 0.49)).toBeNull();
  });
  it("pays (1 − 10%) / chance, at most 15x", () => {
    const q = quote(table, "1M-10M", "up", 4, 1)!;
    expect(q.multiplier).toBeCloseTo(0.9 / q.chance, 9);
    expect(q.thin).toBe(false);
    for (let z = 0.5; z < zRange(table, "1M-10M", "up", 4)![1]; z += 0.1) expect(quote(table, "1M-10M", "up", 4, z)!.multiplier).toBeLessThanOrEqual(15);
  });
  it("borrows a coarser bucket, with 5% more edge, where a tier has too little data", () => {
    const q = quote(table, "100M+", "up", 4, 1)!;
    expect(q.thin).toBe(true);
    expect(q.edge).toBeCloseTo(0.15, 9);
    expect(q.multiplier).toBeCloseTo(0.85 / q.chance, 9);
  });
  it("ends the slider where the data runs out, rather than capping the chance", () => {
    // Past 1.5σ√T, only 3 tokens ever got there: too few to price.
    const few = buildTable(outcomes("1M-10M").filter((o) => o.reach < 1.5 || ["t0", "t1", "t2"].includes(o.token)));
    const range = zRange(few, "1M-10M", "up", 4)!;
    expect(range[1]).toBeLessThan(1.5);
    expect(quote(few, "1M-10M", "up", 4, range[1])!.chance).toBeGreaterThan(0.1);
  });
  it("offers nothing on a token that doesn't move", () => expect(zRange(table, "1M-10M", "up", 4, 0.0005)).toBeNull());
  it("measures distance net of the majors' trend", () => {
    // Up 7.2% over 72h leans 0.1% an hour towards an Up target.
    const drift = Math.log(1.072);
    expect(zOf(1, 1.05, 0.01, 4, drift)).toBeCloseTo((Math.log(1.05) - drift * 4 / 72) / 0.02, 9);
    expect(zOf(1, 0.95, 0.01, 4, drift)).toBeCloseTo((Math.log(1 / 0.95) + drift * 4 / 72) / 0.02, 9);
  });
  it("costs Q(√x − 1) to pump a constant-product pool by x, either way", () => {
    expect(pumpCost(100, 1, 4)).toBeCloseTo(100, 9);
    expect(pumpCost(100, 1, 0.25)).toBeCloseTo(100, 9);
  });
  it("measures past calls on the hour, so a later measure lines up with the stored one", () => {
    const prices = new Float64Array(400).map((_, i) => 1 + 0.05 * Math.sin(i / 7) + 0.01 * Math.cos(i * 1.3));
    for (const end of [3600 * 500, 3600 * 500 + 1500]) {
      const out = outcomesFrom("x", prices, end, () => "1M-10M");
      expect(out.length).toBeGreaterThan(0);
      expect(new Set(out.map((o) => o.open % 3600))).toEqual(new Set([0]));
    }
  });
});

const market: Market = { mint: "m", tier: "1M-10M", major: false, entry: 2, sigma: 0.02, drift: 0, quoteReserveSol: 500 };
const room: Room = {
  capital: 100n * 10n ** 9n, open: 0n, tokenOpen: 0n, paidToday: 0n,
  params: { maxPayoutBps: 100, maxTokenOpenBps: 500, maxTotalOpenBps: 3000, maxTokenDailyBps: 300, maxMultiplierBps: 150_000, paused: false },
};

describe("quotes", () => {
  const user = Keypair.generate().publicKey, mint = Keypair.generate().publicKey;
  const ask = (over: Partial<Parameters<typeof priceCall>[2]> = {}, r: Room = room, m: Market = market) =>
    priceCall(table, m, { user, mint, side: "up", hours: 4, target: targetAt(m, "up", 4, 1), stake: 5n * 10n ** 8n, risk: 50, ...over }, r, 1000, 45);

  it("caps one call's payout at the tightest vault limit", () => {
    expect(payoutRoom(room)).toBe(10n ** 9n);
    // The day's cap counts what's open on the token as well as what it paid today.
    expect(payoutRoom({ ...room, tokenOpen: 2_500_000_000n })).toBe(500_000_000n);
    expect(payoutRoom({ ...room, paidToday: 2_000_000_000n, tokenOpen: 500_000_000n })).toBe(500_000_000n);
    expect(payoutRoom({ ...room, paidToday: 3_000_000_000n })).toBe(0n);
    expect(payoutRoom({ ...room, open: 29_800_000_000n })).toBe(200_000_000n);
    expect(payoutRoom({ ...room, open: 40n * 10n ** 9n })).toBe(0n);
  });
  it("caps it at a quarter of what moving the price to the target would cost", () => {
    expect(pumpLimit(400, 1, 4)).toBe(100n * 10n ** 9n);
    expect(pumpLimit(null, 1, 4)).toBe(2n ** 63n);
  });
  it("puts targets where the chance curve says", () => {
    expect(zOf(2, targetAt(market, "down", 6, 1.3), 0.02, 6)).toBeCloseTo(1.3, 9);
    const odds = oddsFor(table, market, 10n ** 9n, 1000);
    const up = odds.curves.up[4];
    expect(up.length).toBe(24);
    expect(up[0].target).toBeCloseTo(targetAt(market, "up", 4, 0.5), 9);
    expect(up.every((p, i) => i === 0 || (p.target > up[i - 1].target && p.chance < up[i - 1].chance))).toBe(true);
    expect(odds.curves.down[4].every((p) => p.target < 2)).toBe(true);
    expect(odds.curves.up[24].length).toBe(24);
  });
  it("keeps the closest target 0.5σ√T from the price even when the trend leans away from it", () => {
    const major: Market = { ...market, drift: -0.2 };
    const [lo] = targetRange(table, major, "up", 24)!;
    const raw = Math.log(targetAt(major, "up", 24, lo) / 2) / (0.02 * Math.sqrt(24));
    expect(raw).toBeCloseTo(0.5, 9);
  });
  it("signs a quote the program can check, for the terms asked", () => {
    const priced = ask();
    if ("error" in priced) throw new Error(priced.error);
    const q = priced.quote;
    expect(q).toMatchObject({ user, mint, side: "up", duration: 4 * 3600, stake: 5n * 10n ** 8n, risk: 50, expiresTs: 1045, entryPrice: BigInt(2 * PRICE_SCALE) });
    expect(q.multiplierBps).toBe(Math.floor(quote(table, "1M-10M", "up", 4, 1)!.multiplier * MULTIPLIER_ONE));
    expect(q.maxPayout).toBe(pumpLimit(500, 2, targetAt(market, "up", 4, 1)));
    const keeper = Keypair.generate();
    const { message, signature } = signQuote(keeper, q);
    expect(decodeQuote(message)).toEqual(q);
    const pub = createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), keeper.publicKey.toBuffer()]), format: "der", type: "spki" });
    expect(verify(null, message, pub, signature)).toBe(true);
    const other = ask();
    expect("quote" in other && other.quote.nonce).not.toBe(q.nonce);
  });
  it("refuses calls it can't offer, and says why", () => {
    const why = (r: ReturnType<typeof ask>) => ("error" in r ? r.error : "ok");
    expect(why(ask({}, { ...room, params: { ...room.params, paused: true } }))).toMatch(/paused/);
    expect(why(ask({ hours: 3 }))).toMatch(/deadlines/);
    expect(why(ask({ target: 1.99 }))).toMatch(/above the price/);
    expect(why(ask({ side: "down", target: 2.01 }))).toMatch(/below the price/);
    expect(why(ask({ target: 2.001 }))).toMatch(/too close/);
    expect(why(ask({ target: 4 }))).toMatch(/too far/);
    expect(why(ask({ stake: 20n * 10n ** 9n }))).toMatch(/vault can pay at most/);
    expect(why(ask({}, room, { ...market, quoteReserveSol: 1 }))).toMatch(/pool is thin/);
    expect(why(ask())).toBe("ok");
  });
});

describe("settling", () => {
  const terms = { side: "up" as const, entry: 1, target: 1.5, placedTs: 0, deadlineTs: 3600 };
  const flat = (from: number, to: number, price: (ts: number) => number) =>
    Array.from({ length: (to - from) / 10 + 1 }, (_, i) => ({ ts: from + i * 10, price: price(from + i * 10) }));

  it("waits while nothing is decided", () => expect(judge(terms, flat(-300, 1000, () => 1), [], 1000).kind).toBe("wait"));
  it("never counts a hit after the deadline", () => {
    const s = flat(-300, 4000, (ts) => (ts < 3500 ? 1 : 2));
    expect(judge(terms, s, s, 4000)).toEqual({ kind: "miss", why: "deadline" });
  });
  it("finds the longest stretch without prices, including at the ends", () => {
    expect(longestGap([{ ts: 100, price: 1 }, { ts: 900, price: 1 }], 0, 1000)).toBe(800);
    expect(longestGap([], 0, 1000)).toBe(1000);
  });
  it("needs two collapsed prices in a row, and no price since", () => {
    const rules = DEFAULT_RULES;
    expect(collapseTime(terms, [{ ts: 100, price: 1 }, { ts: 110, price: 0.05 }], 500, rules)).toBeNull();
    expect(collapseTime(terms, [{ ts: 100, price: 0.05 }, { ts: 110, price: 0.05 }], 500, rules)).toBe(100);
    expect(collapseTime(terms, [{ ts: 100, price: 0.05 }, { ts: 110, price: 0.05 }], 150, rules)).toBeNull();
    expect(collapseTime(terms, [{ ts: 100, price: 0.05 }, { ts: 110, price: 0.05 }, { ts: 400, price: 0.5 }], 500, rules)).toBeNull();
  });
  it("pays practice calls like real ones", () => {
    const c = { stake: 1000n, atRisk: 500n, multiplierBps: 30_000 };
    expect([practicePayout(c, "hit"), practicePayout(c, "miss"), practicePayout(c, "refunded")]).toEqual([2000n, 500n, 1000n]);
  });
});

describe("screening", () => {
  const holders = (o: { creator?: string; top?: string[]; share?: number } = {}) => ({
    creator: async () => o.creator ?? "c", top: async () => o.top ?? [], share: async () => o.share ?? 0,
  });
  const trades = (t: boolean | "unknown") => ({ traded: async () => t });
  it("keeps out the creator, the top 10 holders, anyone over 0.5% and anyone who traded it in 24h", async () => {
    expect(await screen("u", "m", false, holders(), trades(false), 0)).toBeNull();
    expect(await screen("u", "m", false, holders({ creator: "u" }), trades(false), 0)).toMatch(/created/);
    expect(await screen("u", "m", false, holders({ top: ["x", "u"] }), trades(false), 0)).toMatch(/10 largest/);
    expect(await screen("u", "m", false, holders({ share: 0.0051 }), trades(false), 0)).toMatch(/0.51%/);
    expect(await screen("u", "m", false, holders({ share: 0.005 }), trades(false), 0)).toBeNull();
    expect(await screen("u", "m", false, holders(), trades(true), 0)).toMatch(/traded/);
    expect(await screen("u", "m", false, holders(), trades("unknown"), 0)).toMatch(/too many transactions/);
  });
  it("only checks trading on majors", async () => {
    expect(await screen("u", "m", true, holders({ creator: "u", share: 0.5 }), trades(false), 0)).toBeNull();
    expect(await screen("u", "m", true, holders(), trades(true), 0)).toMatch(/traded/);
  });
  it("reads which tokens a transaction changed for a wallet", () => {
    const bal = (owner: string, mint: string, amount: string) => ({ owner, mint, uiTokenAmount: { amount } });
    const tx = { meta: { preTokenBalances: [bal("u", "a", "5"), bal("u", "b", "1"), bal("x", "c", "1")], postTokenBalances: [bal("u", "a", "5"), bal("u", "b", "3"), bal("x", "c", "2"), bal("u", "d", "1")] } };
    expect([...changedMints(tx, "u")].sort()).toEqual(["b", "d"]);
    expect(changedMints(null, "u").size).toBe(0);
  });
  it("flags wallets first funded by the same wallet, but not faucets and exchanges", async () => {
    const funders: Record<string, string | null> = { a: "f", b: "f", c: "g", d: null };
    for (let i = 0; i < 25; i++) funders[`x${i}`] = "exchange";
    const flags = new FundingFlags(":memory:", async (u) => funders[u]);
    for (const u of Object.keys(funders)) await flags.note(u);
    expect(flags.groups()).toEqual([{ funder: "f", wallets: ["a", "b"] }]);
  });
});

describe("price history", () => {
  it("makes 5-minute bars from samples, topped up by the backfill, holding prices across short gaps", async () => {
    const samples = new SampleStore(":memory:");
    const end = 3000 * 300;
    // Samples for the last 30 minutes, two per bar.
    for (let ts = end - 1800 + 60; ts <= end; ts += 150) samples.add("m", ts, ts > end - 600 ? 2 : 1);
    const h = new PriceHistory(":memory:", samples, async () => Array.from({ length: 12 }, (_, i) => ({ ts: end - 3600 + i * 300, price: 3 })));
    expect(h.coverage("m", end, 12)).toBeCloseTo(6 / 12, 9);
    await h.ensure("m", end, 1);
    const { prices } = h.bars("m", end, 12);
    expect([...prices]).toEqual([3, 3, 3, 3, 3, 3, 1, 1, 1, 1, 2, 2]);
    // Missing for up to 30 minutes keeps the last price, then it's unknown.
    expect([...h.bars("m", end + 2400, 12).prices].filter(Number.isFinite)).toEqual([1, 1, 2, 2, 2, 2, 2, 2, 2, 2]);
  });

  it("records when a token's history starts, if the backfill finds its start", async () => {
    const samples = new SampleStore(":memory:");
    const now = 100 * 3600;
    // Asked for 25 hours, the first price comes 5 hours ago: the pool started then.
    const young = new PriceHistory(":memory:", samples, async () => [{ ts: now - 5 * 3600, price: 1 }, { ts: now - 3600, price: 2 }]);
    await young.ensure("m", now, 25);
    expect(young.born("m")).toBe(now - 5 * 3600);
    expect(young.bornSince(now - 6 * 3600)).toEqual([{ mint: "m", ts: now - 5 * 3600 }]);
    // Prices from the start of the window just mean the token is older.
    const old = new PriceHistory(":memory:", samples, async () => [{ ts: now - 25 * 3600 + 300, price: 1 }]);
    await old.ensure("m", now, 25);
    expect(old.born("m")).toBeNull();
  });
});

describe("young tokens", () => {
  const young = (n: number): Outcome[] => outcomes("young", n, 10).filter((o) => o.dir === "up").map((o) => ({ ...o, dir: "up" }));
  it("borrow only from other young tokens, and lend to nobody", () => {
    const t = buildTable([...outcomes("1M-10M", 300, 20), ...young(400)]);
    // Young outcomes stay out of the all-tier bucket that mature tiers fall back on.
    expect(t.points["*|*|4"][0].calls).toBe(600);
    expect(t.points["young|*|4"][0].calls).toBe(400);
    // Down on a young token has no outcomes of its own, so it borrows the pooled young bucket, with the thin edge on top.
    const q = quote(t, "young", "down", 4, 1)!;
    expect(q.thin).toBe(true);
    expect(q.edge).toBeCloseTo(RULES.edge + RULES.youngEdge + RULES.thinEdge, 9);
    expect(quote(buildTable(outcomes("1M-10M")), "young", "up", 4, 1)).toBeNull();
  });
  it("pay 10% more edge than the same data on a mature token", () => {
    const t = buildTable([...outcomes("young", 4000, 20), ...outcomes("1M-10M")]);
    const y = quote(t, "young", "up", 4, 1)!, m = quote(t, "1M-10M", "up", 4, 1)!;
    expect(y.chance).toBeCloseTo(m.chance, 9);
    expect(y.edge).toBeCloseTo(m.edge + RULES.youngEdge, 9);
    expect(y.multiplier).toBeCloseTo((1 - RULES.edge - RULES.youngEdge) / y.chance, 9);
  });
  it("pay at most 0.25% of the vault per call, on-chain as well", () => {
    const t = buildTable(outcomes("young", 4000, 20));
    const m: Market = { ...market, tier: "young" };
    expect(callRoom(m, room)).toBe(250_000_000n);
    expect(callRoom(market, room)).toBe(10n ** 9n);
    const q = priceCall(t, m, { user: Keypair.generate().publicKey, mint: Keypair.generate().publicKey, side: "up", hours: 4, target: targetAt(m, "up", 4, 1), stake: 10n ** 8n, risk: 50 }, room, 1000, 45);
    if ("error" in q) throw new Error(q.error);
    expect(q.quote.maxPayout).toBe(250_000_000n);
    const big = priceCall(t, m, { user: Keypair.generate().publicKey, mint: Keypair.generate().publicKey, side: "up", hours: 4, target: targetAt(m, "up", 4, 1), stake: 10n ** 9n, risk: 100 }, room, 1000, 45);
    expect(big).toEqual({ error: expect.stringMatching(/at most 0\.250 SOL/) });
    expect(oddsFor(t, m, callRoom(m, room), 1000)).toMatchObject({ young: true, curves: { up: { 4: expect.arrayContaining([expect.objectContaining({ maxPayout: "250000000" })]) } } });
  });
  it("measure calls in a token's first day, from an hour of history, on the hour", () => {
    // Born on the hour, wobbling 2% every 5 minutes, for 30 hours.
    const n = 30 * 12, endTs = 1000 * 3600 + n * 300;
    const prices = Float64Array.from({ length: n }, (_, i) => 1 + 0.02 * Math.sin(i));
    const out = youngOutcomesFrom("t", prices, endTs, 0, () => "young");
    const opens = [...new Set(out.map((o) => o.open))];
    const born = endTs - (n - 1) * 300;
    expect(opens.every((o) => o % 3600 === 0 && o - born >= 3600 && o - born < 24 * 3600)).toBe(true);
    expect(opens.length).toBe(23);
    expect(out.every((o) => o.tier === "young")).toBe(true);
    // Below the market cap filter, nothing.
    expect(youngOutcomesFrom("t", prices, endTs, 0, () => null)).toEqual([]);
  });
});

describe("odds store", () => {
  it("keeps outcomes once, rebuilds tables, and logs quotes and results", () => {
    const s = new OddsStore(":memory:");
    s.addOutcomes([{ token: "t", dir: "up", hours: 1, tier: "1M-10M", reach: 1, open: 3600 }], "backfill");
    s.addOutcomes([{ token: "t", dir: "up", hours: 1, tier: "1M-10M", reach: 9, open: 3600 }, { token: "t", dir: "up", hours: 1, tier: "1M-10M", reach: 2, open: 7200 }], "keeper");
    expect(s.outcomes(0).map((o) => o.reach)).toEqual([1, 2]);
    expect(s.table()).toBeNull();
    const t: Table = s.rebuild(0, 99);
    expect(s.table()).toEqual(t);
    const result = (user: string, status: string, stake: number, paid: number, chanceBps = 2000) => ({
      call: `${user}${stake}${status}`, nonce: "1", user, mint: "m", side: "up" as const, entry: 1, target: 2, placedTs: 0, deadlineTs: 3600, chanceBps,
      multiplierBps: 40_000, status, why: "", hitTs: null, settledTs: 10, paid: String(paid * 1e9), stake: String(stake * 1e9), atRisk: "0", payout: "0",
    });
    s.logResult(result("a", "hit", 1, 3));
    s.logResult(result("a", "miss", 1, 0.5));
    s.logResult(result("b", "miss", 2, 1));
    s.logResult(result("b", "void", 5, 5));
    expect(s.leaderboard(0)).toEqual([
      { user: "a", calls: 2, hits: 1, profit: 1.5, staked: 2 },
      { user: "b", calls: 1, hits: 0, profit: -1, staked: 2 },
    ]);
    expect(s.calibration()).toEqual({ calls: 3, shown: 0.2, hits: 1 });
    expect(s.results("b").map((r) => r.status).sort()).toEqual(["miss", "void"]);
  });
  it("seeds a fresh keeper from the committed outcomes, once", () => {
    const s = new OddsStore(":memory:");
    expect(seedIfEmpty(s, 1000, SEED_FILE)).toBeGreaterThan(200_000);
    expect(Object.keys(s.table()!.points).some((k) => k.startsWith("young|"))).toBe(true);
    expect(seedIfEmpty(s, 2000, SEED_FILE)).toBe(0);
    const path = `${process.env.TMPDIR ?? "/tmp"}/wig-seed-${process.pid}.csv.gz`;
    const rows = [{ token: "b", dir: "up" as const, hours: 4, open: 3600, tier: "young" as Tier, reach: 1.23456 }, { token: "a", dir: "down" as const, hours: 1, open: 7200, tier: "majors" as Tier, reach: 0.5 }];
    writeSeed(rows, path);
    expect(readSeed(path)).toEqual([{ ...rows[0], reach: 1.2346 }, rows[1]]);
    rmSync(path);
  });
  it("keeps young-token quotes and results apart", () => {
    const s = new OddsStore(":memory:");
    const q = (nonce: string, tier: Tier, ageHours: number | null = null) => s.logQuote({ nonce, ts: 0, user: "u", mint: "m", side: "up", entry: 1, target: 2, hours: 1, tier, z: 1, sigma: 0.1, chance: 0.3, multiplier: 2, thin: false, stake: "1", risk: 50, maxPayout: "1", ageHours });
    const r = (nonce: string, status: string) => s.logResult({ call: `c${nonce}`, nonce, user: "u", mint: "m", side: "up", entry: 1, target: 2, placedTs: 0, deadlineTs: 3600,
      chanceBps: 3000, multiplierBps: 20_000, status, why: "", hitTs: null, settledTs: 10, paid: "0", stake: "1", atRisk: "0", payout: "0" });
    q("1", "young"); q("2", "1M-10M"); q("3", "young");
    r("1", "hit"); r("2", "miss"); r("3", "miss");
    expect(s.calibration()).toEqual({ calls: 1, shown: 0.3, hits: 0 });
    expect(s.calibration(true)).toEqual({ calls: 2, shown: 0.3, hits: 1 });
    expect(s.analytics(0)).toMatchObject([{ young: 0, calls: 1 }, { young: 1, calls: 2, hits: 1 }]);
  });
  it("splits vault P&L by direction and token age, and writes it into the weekly report", () => {
    const s = new OddsStore(":memory:");
    let n = 0;
    // A call with 1 SOL at risk: a miss leaves it with the vault, a hit pays `paid` (its own 1 SOL plus the win).
    const call = (side: "up" | "down", tier: Tier, ageHours: number | null, hit: boolean, paid = 0, settledTs = 100 * 86400) => {
      const nonce = String(++n);
      s.logQuote({ nonce, ts: 0, user: "u", mint: "m", side, entry: 1, target: 2, hours: 1, tier, z: 1, sigma: 0.1, chance: 0.25, multiplier: 3, thin: false, stake: "1", risk: 100, maxPayout: "1", ageHours });
      s.logResult({ call: `c${nonce}`, nonce, user: "u", mint: "m", side, entry: 1, target: 2, placedTs: 0, deadlineTs: 3600, chanceBps: 2500,
        multiplierBps: 30_000, status: hit ? "hit" : "miss", why: "", hitTs: null, settledTs, paid: String(paid * 1e9), stake: String(1e9), atRisk: String(1e9), payout: "0" });
    };
    call("up", "young", 3, true, 3); call("up", "young", 5, false); // up: +1 − 2 = −1 on 2 at risk
    call("down", "1M-10M", 72, false); call("down", "majors", null, false); call("down", "1M-10M", 500, false); // down: +3 on 3
    call("down", "1M-10M", 72, false, 0, 0); // settled long ago: not in this week
    const { bySide, byAge } = s.pnl(90 * 86400);
    expect(bySide.map((r) => [r.name, r.calls, r.profit, r.pnl])).toEqual([["up", 2, -1, -0.5], ["down", 3, 3, 1]]);
    expect(byAge.map((r) => [r.name, r.calls, r.profit])).toEqual([["1-24h", 2, -1], ["1-15d", 1, 1], ["15d+", 1, 1], ["majors", 1, 1]]);
    const md = weeklyReport(s, 100 * 86400 + 60);
    expect(md).toContain("| Up | 2 | 25.0% | 50.0% | 2.000 | -1.000 | -50.0% |");
    expect(md).toContain("| 1–24h (young) | 2 |");
    expect(md).toContain("**Up lost the vault money this week.**");
  });
  it("logs token age, and keeps new launches by age apart", () => {
    const s = new OddsStore(":memory:");
    const q = (nonce: string, tier: Tier, ageHours: number | null) => s.logQuote({ nonce, ts: 0, user: "u", mint: "m", side: "up", entry: 1, target: 2, hours: 1, tier, z: 1, sigma: 0.1, chance: 0.3, multiplier: 2, thin: false, stake: "1", risk: 50, maxPayout: "1", ageHours });
    const r = (nonce: string) => s.logResult({ call: `c${nonce}`, nonce, user: "u", mint: "m", side: "up", entry: 1, target: 2, placedTs: 0, deadlineTs: 3600,
      chanceBps: 3000, multiplierBps: 20_000, status: "miss", why: "", hitTs: null, settledTs: 10, paid: "0", stake: "1", atRisk: "0", payout: "0" });
    q("1", "young", 3); q("2", "1M-10M", 72); q("3", "1M-10M", 400); q("4", "1M-10M", null);
    for (const n of ["1", "2", "3", "4"]) r(n);
    const db = (s as unknown as { db: { prepare(sql: string): { all(): unknown[] } } }).db;
    expect(db.prepare("SELECT nonce, age_bucket FROM launch_quotes ORDER BY nonce").all()).toEqual([{ nonce: "1", age_bucket: "1-24h" }, { nonce: "2", age_bucket: "1-15d" }]);
    expect(db.prepare("SELECT nonce, age_hours, age_bucket FROM launch_results ORDER BY nonce").all()).toEqual([
      { nonce: "1", age_hours: 3, age_bucket: "1-24h" }, { nonce: "2", age_hours: 72, age_bucket: "1-15d" }]);
  });
});

