import { confirm, durationLabel, EXPIRIES, lossOf, moveFactor, winOf } from "@wig/client";
import { Keeper } from "../src/keeper";
import type { Feed } from "../src/feed";
import { pacedFetch } from "../src/http";
import { changes, HoldingStore, minimums, type Snapshot } from "../src/holdings";
import * as anchor from "@coral-xyz/anchor";
import type { RoundAccount } from "@wig/client";
import { describe, expect, it } from "vitest";
import { byDepth, doubtful, type Pair } from "../src/dexscreener";
import { divergence, vet } from "../src/feed";
import type { JupiterToken } from "../src/jupiter";
import { needsSamples, nextAction } from "../src/lifecycle";
import { isLiquid, isStable, shortlist, trackedSet } from "../src/listing";
import { curveUsd, decodeCurve, reserveUsd } from "../src/curves";
import { identify, LAUNCHLAB_PROGRAM, DBC_PROGRAM, PUMP_PROGRAM, ETCHY_PROGRAM } from "../src/launchpads";
import { readMint } from "../src/mainnet";
import { MAJORS, readPyth } from "../src/majors";
import { deepestPool } from "../src/market";
import { TokenStore, toPublic, type TokenRow } from "../src/tokens";
import { readOpen } from "../src/api";
import { PublicKey } from "@solana/web3.js";
import { split } from "../src/distributor";
import { checkQuote } from "../src/swap";
import { sampling, SampleStore, toOnChain, twap } from "../src/twap";
import { VolumeStore } from "../src/volume";

const every10 = (from: number, to: number, price: (ts: number) => number) =>
  Array.from({ length: (to - from) / 10 + 1 }, (_, i) => ({ ts: from + i * 10, price: price(from + i * 10) }));

describe("twap", () => {
  it("is the price when it doesn't move", () => expect(twap(every10(700, 1000, () => 2), 1000, 300, 10)).toBeCloseTo(2, 12));
  it("averages over time and ignores samples outside the window", () => {
    const s = every10(0, 2000, (ts) => (ts < 700 || ts > 1000 ? 999 : ts < 850 ? 1 : 3));
    expect(twap(s, 1000, 300, 10)).toBeCloseTo(2, 12);
  });
  it("barely moves on a last-second spike", () => {
    const s = every10(700, 1000, (ts) => (ts >= 990 ? 10 : 1));
    expect(twap(s, 1000, 300, 10)).toBeCloseTo(1.3, 6);
  });
  it("tolerates scattered misses but not too few samples or a long gap", () => {
    expect(twap(every10(700, 1000, () => 2).filter((_, i) => i % 2), 1000, 300, 10)).toBeCloseTo(2, 12);
    expect(twap(every10(700, 780, () => 2), 1000, 300, 10)).toBeNull();
    expect(twap(every10(700, 830, () => 2), 1000, 300, 10)).toBeNull();
    expect(twap([], 1000, 300, 10)).toBeNull();
  });
});

describe("price check", () => {
  const pair = (address: string, priceUsd: string, usd: number, chainId = "solana"): Pair =>
    ({ chainId, pairAddress: "p", baseToken: { address }, quoteToken: { address: "q", symbol: "Q" }, priceUsd, liquidity: { usd } });
  const none = { pyth: new Map(), jupiter: new Map(), pools: new Map(), curves: new Map() };
  it("orders each token's Solana pools by depth, ignoring other chains and missing prices", () => {
    const m = byDepth([pair("a", "1", 10), pair("a", "2", 99), pair("a", "3", 50), pair("b", "7", 1), pair("a", "9", 1e9, "base"), pair("c", "0", 5)]);
    expect([...m].map(([k, p]) => [k, p[0].priceUsd])).toEqual([["a", "2"], ["b", "7"]]);
  });
  it("keeps Jupiter's own price within 10%, and drops the rest", () => {
    const jupiter = new Map([["ok", 1.09], ["edge", 0.91], ["far", 1.11], ["alone", 1]]);
    const pools = new Map([["ok", 1], ["edge", 1], ["far", 1], ["missing", 1]]);
    const r = vet(["ok", "edge", "far", "alone", "missing"], { ...none, jupiter, pools }, 0.1);
    expect([...r.agreed]).toEqual([["ok", 1.09], ["edge", 0.91]]);
    expect(r.rejected.map((x) => x.mint)).toEqual(["far", "alone", "missing"]);
  });
  it("uses the curve when Jupiter has no price, but never checks the curve against itself", () => {
    const one = (from: object) => vet(["t"], { ...none, ...from }, 0.1).agreed.get("t");
    const at = (v: number) => new Map([["t", v]]);
    expect(one({ curves: at(1), pools: at(1.05) })).toBe(1);
    expect(one({ curves: at(1), pools: at(1.2) })).toBeUndefined();
    expect(one({ curves: at(1) })).toBeUndefined();
    expect(one({ jupiter: at(1.02), curves: at(1) })).toBe(1.02);
  });
  it("prices majors from Pyth, checked against Jupiter, and falls back to Jupiter", () => {
    const one = (from: object) => vet(["t"], { ...none, ...from }, 0.1).agreed.get("t");
    const at = (v: number) => new Map([["t", v]]);
    expect(one({ pyth: at(100), jupiter: at(101), pools: at(50) })).toBe(100);
    expect(one({ pyth: at(100), jupiter: at(120), pools: at(100) })).toBeUndefined();
    expect(one({ pyth: at(100) })).toBeUndefined();
    expect(one({ jupiter: at(101), pools: at(100) })).toBe(101);
  });
  it("treats zero, NaN and missing prices as unusable", () => {
    for (const bad of [0, NaN, undefined, -1]) {
      expect(divergence(bad, 1)).toBeNull();
      expect(divergence(1, bad)).toBeNull();
    }
  });
  it("scales to the program's units", () => expect(toOnChain(0.0000019245)).toBe(1_924_500n));
});

describe("sample store", () => {
  it("returns a mint's samples in range and prunes old ones", () => {
    const s = new SampleStore(":memory:");
    for (const ts of [10, 20, 30]) s.add("a", ts, ts);
    s.add("b", 20, 5);
    expect(s.range("a", 15, 30).map((x) => x.ts)).toEqual([20, 30]);
    s.prune(30);
    expect(s.range("a", 0, 100).map((x) => x.ts)).toEqual([30]);
  });
});

describe("token lists", () => {
  const now = 1_800_000_000;
  const DAY_MIN = 24 * 60;
  const token = (id: string, over: Partial<JupiterToken> = {}, ageMin = 60): JupiterToken => ({
    id, symbol: "X", decimals: 6, liquidity: 10_000, usdPrice: 0.01, stats24h: { buyVolume: 200_000, sellVolume: 100_000, priceChange: 5 },
    firstPool: { createdAt: new Date((now - ageMin * 60) * 1000).toISOString() }, ...over,
  });
  const run = (...t: JupiterToken[]) => {
    const r = shortlist(t, now, { minAgeMinutes: 30, maxAgeDays: 30, minLiquidityUsd: 8000, establishedLiquidityUsd: 500_000, establishedVolumeUsd: 250_000 });
    return { fresh: r.fresh.map((x) => x.id), established: r.established.map((x) => x.id) };
  };
  const deep = { liquidity: 600_000 };
  it("new: 30 minutes to 30 days old", () => {
    expect(run(token("ok"), token("young", deep, 29), token("edge", {}, 30), token("month", {}, 30 * DAY_MIN), token("thin", { liquidity: 3999 }),
      token("ageless", { ...deep, firstPool: undefined }))).toEqual({ fresh: ["ok", "edge", "month"], established: [] });
  });
  it("established: older, with $250k of volume; never majors or stablecoins", () => {
    const old = 40 * DAY_MIN;
    expect(run(token("ok", deep, old), token("quiet", { ...deep, stats24h: { buyVolume: 1, sellVolume: 249_998 } }, old), token("thin", { liquidity: 249_000 }, old),
      token(Object.keys(MAJORS)[0], deep, old), token("usd", { ...deep, usdPrice: 0.9995, stats24h: { buyVolume: 1e6, priceChange: 0.01 } }, old)))
      .toEqual({ fresh: [], established: ["ok"] });
  });
  it("puts the busiest first", () => {
    const vol = (id: string, v: number) => token(id, { stats24h: { buyVolume: v, sellVolume: v } });
    expect(run(vol("a", 1), vol("b", 3), vol("c", 2)).fresh).toEqual(["b", "c", "a"]);
  });
  it("a token passing through $1 isn't a stablecoin", () => {
    expect(isStable(token("x", { usdPrice: 1.001, stats24h: { priceChange: 8 } }))).toBe(false);
  });
  it("tracks majors, then recently called, then automatic tokens, up to the limit", () => {
    const H = 3600;
    const called = new Map([["old", now - 48 * H], ["b", now - 47 * H], ["a", now - H], ["auto1", now - 2 * H]]);
    const run = (max: number) => trackedSet(["SOL"], called, ["auto1", "auto2"], () => true, now, 48 * H, max);
    expect(run(500)).toEqual(["SOL", "a", "auto1", "b", "auto2"]);
    expect(run(3)).toEqual(["SOL", "a", "auto1"]);
  });
  it("drops tokens under the liquidity floor, whether listed automatically or called", () => {
    const usd = new Map<string, number | null>([["auto", 8000], ["autoThin", 7999.99], ["called", 9000], ["calledThin", 2199], ["unpriced", null]]);
    const liquid = (m: string) => isLiquid(usd.has(m) ? { category: "new", liquidityUsd: usd.get(m)! } : undefined, 8000);
    const called = new Map(["called", "calledThin", "unpriced", "neverMeasured"].map((m) => [m, now]));
    expect(trackedSet(["SOL"], called, ["auto", "autoThin"], liquid, now, 3600, 500)).toEqual(["SOL", "called", "auto"]);
    expect(isLiquid({ category: "majors", liquidityUsd: null }, 8000)).toBe(true);
  });
});

describe("launchpads", () => {
  const mint = "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump";
  const name = (e: Parameters<typeof identify>[1], m = mint) => { const v = identify(m, e); return `${v.launchpad.slug}/${v.via}`; };
  it("goes by the program, then the platform's fee wallet on shared programs", () => {
    expect(name({ program: PUMP_PROGRAM })).toBe("pumpfun/program");
    expect(name({ program: ETCHY_PROGRAM })).toBe("etchy/program");
    expect(name({ program: LAUNCHLAB_PROGRAM, feeWallet: "5CEbueQnq1Ym2uSSx2xXds3jQAqT1BDnkA59RZobSPAG" })).toBe("stonkfun/program");
    expect(name({ program: LAUNCHLAB_PROGRAM, feeWallet: "someone else" })).toBe("launchlab/program");
    expect(name({ program: DBC_PROGRAM, feeWallet: "CwvyvNt9DrvcVjtaPCmkdhsquoNshxFRta7HyzJxSVEw" })).toBe("etchy/program");
    expect(name({ program: DBC_PROGRAM })).toBe("meteora-dbc/program");
  });
  it("lets Jupiter's label name a platform on a shared program, but not overrule another program", () => {
    expect(name({ program: DBC_PROGRAM, label: "Believe" })).toBe("believe/label");
    expect(name({ program: DBC_PROGRAM, label: "met-dbc" })).toBe("meteora-dbc/program");
    expect(name({ program: PUMP_PROGRAM, label: "Believe" })).toBe("pumpfun/program");
  });
  it("uses the address ending last, and otherwise says Other", () => {
    expect(name({})).toBe("pumpfun/suffix");
    expect(name({ label: "stonkfun" })).toBe("stonkfun/label");
    expect(name({ label: "metadao" }, "So11111111111111111111111111111111111111112")).toBe("other/none");
  });
});

describe("bonding curves", () => {
  const put = (size: number, fields: [number, bigint | string | number][]) => {
    const d = Buffer.alloc(size);
    for (const [at, v] of fields) {
      if (typeof v === "bigint") d.writeBigUInt64LE(v, at);
      else if (typeof v === "number") d[at] = v;
      else new PublicKey(v).toBuffer().copy(d, at);
    }
    return d;
  };
  const WBTC = "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh";
  const mint = (decimals: number, multiplier = 1) => ({ decimals, multiplier, canMint: false, canFreeze: false });
  // Real account values, read from mainnet on 2026-12-21.
  it("reads a pump.fun curve paired with WBTC", () => {
    const c = decodeCurve({ owner: PUMP_PROGRAM, data: put(206, [[8, 663_451_595_749_075n], [16, 11_759_591n], [32, 4_488_690n], [83, WBTC]]) })!;
    expect(c).toMatchObject({ active: true, quote: WBTC });
    // DexScreener showed $0.000007954 at that moment.
    expect(curveUsd(c, mint(6), mint(8), 45_086)).toBeCloseTo(0.00000799, 7);
    expect(reserveUsd(c, mint(8), 45_086)).toBeCloseTo(2023.8, 0);
  });
  it("reads SOL as the quote when a pump.fun curve names none, and knows when it's finished", () => {
    const c = decodeCurve({ owner: PUMP_PROGRAM, data: put(206, [[8, 1n], [48, 1]]) })!;
    expect(c).toMatchObject({ active: false, quote: "So11111111111111111111111111111111111111112" });
  });
  it("prices a LaunchLab curve from virtual plus real reserves, scaled by the quote's multiplier", () => {
    const data = put(429, [[17, 0], [37, 1_000_000n], [45, 400n], [53, 200_000n], [61, 100n], [237, WBTC]]);
    const c = decodeCurve({ owner: LAUNCHLAB_PROGRAM, data })!;
    expect(c).toEqual({ active: true, price: 500 / 800_000, reserve: 100, quote: WBTC });
    // PreStocks show 10 units for every raw one after their split, and are priced per shown unit.
    expect(curveUsd(c, mint(6), mint(9, 10), 97) / curveUsd(c, mint(6), mint(9), 97)).toBeCloseTo(10);
    data[17] = 2;
    expect(decodeCurve({ owner: LAUNCHLAB_PROGRAM, data })!.active).toBe(false);
  });
  it("reads a Meteora curve's square-root price", () => {
    const c = decodeCurve({ owner: DBC_PROGRAM, data: put(424, [[240, 3_005_577n], [280, 1_974_347_974_871_100n], [305, 0]]) })!;
    // ECAT, paired with WBTC: Jupiter showed $0.000005158.
    expect(curveUsd(c, mint(6), mint(8), 45_086)).toBeCloseTo(0.00000516, 7);
  });
  it("ignores accounts of other programs", () => expect(decodeCurve({ owner: "x", data: put(429, []) })).toBeNull());
  it("applies a new multiplier from its start time", () => {
    const info = { decimals: 8, freezeAuthority: "f", extensions: [{ extension: "scaledUiAmountConfig", state: { multiplier: "1", newMultiplier: "10", newMultiplierEffectiveTimestamp: 100 } }] };
    expect([readMint(info, 99).multiplier, readMint(info, 100).multiplier, readMint({ decimals: 6 }, 0).multiplier]).toEqual([1, 10, 1]);
    expect(readMint(info, 0)).toMatchObject({ canMint: false, canFreeze: true });
  });
  it("values a pool at twice its quote side, in the deepest priced pool", () => {
    const p = (quote: string, amount: number): Pair => ({ chainId: "solana", pairAddress: "", baseToken: { address: "t" }, quoteToken: { address: quote, symbol: "" }, liquidity: { quote: amount } });
    expect(deepestPool([p("a", 10), p("b", 1), p("junk", 1e12)], new Map([["a", 2], ["b", 100]]))?.usd).toBe(200);
    expect(deepestPool([p("junk", 1e12)], new Map())).toBeNull();
  });
  it("doubts top pools whose claimed value isn't backed by a common quote asset", () => {
    const sol = "So11111111111111111111111111111111111111112";
    const top = (quote: string, amount: number, usd: number): Pair => ({
      chainId: "solana", pairAddress: "", baseToken: { address: "t" }, quoteToken: { address: quote, symbol: "" }, priceUsd: "0.001", priceNative: "0.00001", liquidity: { quote: amount, usd },
    });
    expect(doubtful(top(sol, 100, 20_000))).toBe(false);
    // Real case: STATS paired with a worthless token, claiming $7.2M.
    expect(doubtful(top("MM", 992_042, 7_216_872))).toBe(true);
    expect(doubtful(top(sol, 1, 5_000_000))).toBe(true);
    expect(doubtful(top(sol, 0, 0))).toBe(false);
  });
});

describe("Pyth", () => {
  const feed = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
  const at = 1_800_000_000;
  const update = (over: { conf?: bigint; age?: number; level?: number } = {}) => {
    const d = Buffer.alloc(134);
    d[40] = over.level ?? 1;
    Buffer.from(feed, "hex").copy(d, 41);
    d.writeBigInt64LE(5_751_137_962n, 73);
    d.writeBigUInt64LE(over.conf ?? 2_461_698n, 81);
    d.writeInt32LE(-8, 89);
    d.writeBigInt64LE(BigInt(at - (over.age ?? 10)), 93);
    return { owner: "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ", data: d };
  };
  it("reads a fresh price and refuses anything doubtful", () => {
    expect(readPyth(update(), feed, at)).toBeCloseTo(57.51137962, 8);
    expect(readPyth(update({ age: 121 }), feed, at)).toBeNull();
    expect(readPyth(update({ conf: 60_000_000n }), feed, at)).toBeNull();
    expect(readPyth(update({ level: 0 }), feed, at)).toBeNull();
    expect(readPyth(update(), "00".repeat(32), at)).toBeNull();
    expect(readPyth({ ...update(), owner: "someone" }, feed, at)).toBeNull();
  });
});

describe("token store and API", () => {
  const row: TokenRow = { mint: "m", category: "new", launchpad: "stonkfun", via: "program", quoteMint: "q", quoteSymbol: "NVDAx", curve: null, liquidityUsd: 9000, listed: false };
  it("keeps rows, listings, call times and the automatic list", () => {
    const s = new TokenStore(":memory:");
    s.put(row);
    s.setListed(["m"]);
    expect(s.all().get("m")).toEqual({ ...row, listed: true });
    s.called("m", 10); s.called("m", 5);
    expect([...s.calls()]).toEqual([["m", 10]]);
    s.setAuto(["b", "a"]); s.setAuto(["z", "m"]);
    expect(s.auto()).toEqual(["z", "m"]);
  });
  it("publishes launchpad details, and none for majors", () => {
    expect(toPublic(row)).toEqual({
      mint: "m", category: "new", launchpad: { name: "StonkFun", slug: "stonkfun", icon: "/launchpads/stonkfun.png", url: "https://www.stonkfun.xyz" },
      quote_asset: { mint: "q", symbol: "NVDAx" }, liquidity_usd: 9000, listed: false,
    });
    expect(toPublic({ ...row, launchpad: null, quoteMint: null })).toMatchObject({ launchpad: null, quote_asset: null });
  });
  it("only accepts well-formed requests to open a round", () => {
    const wsol = "So11111111111111111111111111111111111111112";
    const good = { mint: wsol, user: wsol, duration: 3600, side: "up", stake: "100000000", risk: 25, holds: false };
    expect(readOpen(good)).toMatchObject({ duration: 3600, stake: 100_000_000n });
    for (const bad of [{ mint: "x" }, { duration: 60 }, { duration: 30 * 86400 }, { side: "sideways" }, { stake: "-1" }, { stake: "1.5" }, { risk: 101 }, { risk: "abc" }]) {
      expect(() => readOpen({ ...good, ...bad })).toThrow();
    }
  });
});

describe("expiries", () => {
  it("depend on the kind of token", () => {
    const labels = Object.fromEntries(Object.entries(EXPIRIES).map(([c, e]) => [c, e.map(durationLabel)]));
    expect(labels).toEqual({ new: ["15m", "1h", "4h"], established: ["1h", "4h", "24h"], majors: ["1h", "4h", "24h", "7d"] });
  });
  it("set how often prices are sampled", () => {
    const of = (d: number) => sampling(d, { twapWindow: 300, sampleSeconds: 10 });
    expect(of(900)).toEqual({ window: 120, every: 10 });
    expect(of(3600)).toEqual({ window: 300, every: 20 });
    for (const d of [4 * 3600, 86400, 7 * 86400]) expect(of(d)).toEqual({ window: 300, every: 30 });
  });
});

describe("volume per expiry", () => {
  const SOL = 1_000_000_000;
  const row = (duration: number, openTs: number, stake: [number, number], key = PublicKey.unique()) => ({
    key,
    account: {
      mint: PublicKey.unique(), duration: new anchor.BN(duration), openTs: new anchor.BN(openTs), upCount: 1, downCount: stake[1] ? 1 : 0,
      upStake: new anchor.BN(stake[0] * SOL), downStake: new anchor.BN(stake[1] * SOL), upAtRisk: new anchor.BN(stake[0] * SOL / 4), downAtRisk: new anchor.BN(stake[1] * SOL / 4),
    } as unknown as RoundAccount,
  });
  it("adds up rounds once each, by expiry and category", () => {
    const v = new VolumeStore(":memory:");
    const key = PublicKey.unique();
    v.record(row(900, 100, [1, 0], key), "new");
    v.record(row(900, 100, [1, 3], key), "new");
    v.record(row(3600, 200, [2, 2]), "new");
    v.record(row(3600, 300, [4, 0]), "majors");
    const { expiries } = v.report(0);
    expect(expiries.map((e) => [e.expiry, e.rounds, e.calls, e.stake_sol, e.at_risk_sol])).toEqual([
      ["15m", 1, 2, 4, 1], ["1h", 2, 3, 8, 2], ["4h", 0, 0, 0, 0], ["24h", 0, 0, 0, 0], ["7d", 0, 0, 0, 0],
    ]);
    expect(expiries[1].by_category).toEqual({ new: { rounds: 1, calls: 2, stake_sol: 4, at_risk_sol: 1 }, majors: { rounds: 1, calls: 1, stake_sol: 4, at_risk_sol: 1 } });
    expect(v.report(250).expiries.map((e) => e.stake_sol)).toEqual([0, 4, 0, 0, 0]);
  });
});

describe("round actions", () => {
  const bn = (n: number) => new anchor.BN(n);
  const DAY = 86400;
  const round = (over: object) => ({
    status: { open: {} }, duration: bn(3600), lockTs: bn(1000), endTs: bn(4600), settledTs: bn(0), upAtRisk: bn(1), downAtRisk: bn(1),
    owed: bn(2), upCount: 1, downCount: 1, ...over,
  }) as unknown as RoundAccount;
  const act = (over: object, now: number) => nextAction(round(over), now, 30 * DAY);
  it("open", () => {
    expect(act({}, 999)).toBe("none");
    expect(act({}, 1000)).toBe("lock");
    expect(act({ downAtRisk: bn(0) }, 1000)).toBe("cancel");
    // Refund delay is max(1h, duration)
    expect(act({}, 1000 + 3600)).toBe("cancel");
    expect(act({ duration: bn(DAY), endTs: bn(1000 + DAY) }, 1000 + DAY - 1)).toBe("lock");
  });
  it("rounds from before the caps are refunded at once", () => {
    expect(act({ maxMoveBps: 0 }, 1)).toBe("cancel");
    expect(act({ maxMoveBps: 0, status: { locked: {} } }, 1001)).toBe("cancel");
    expect(act({ maxMoveBps: 0, status: { cancelled: {} } }, 1001)).toBe("none");
  });
  it("locked", () => {
    const locked = { status: { locked: {} } };
    expect(act(locked, 4599)).toBe("none");
    expect(act(locked, 4600)).toBe("settle");
    expect(act(locked, 4600 + 3599)).toBe("settle");
    expect(act(locked, 4600 + 3600)).toBe("cancel");
    expect(act({ ...locked, duration: bn(7 * DAY) }, 4600 + 7 * DAY - 1)).toBe("settle");
  });
  it("final", () => {
    const won = { status: { upWon: {} }, settledTs: bn(5000) };
    expect(act(won, 5000 + 31 * DAY)).toBe("none");
    expect(act({ ...won, owed: bn(0) }, 6000)).toBe("none");
    expect(act({ ...won, owed: bn(0) }, 5000 + 30 * DAY)).toBe("close");
    expect(act({ status: { cancelled: {} }, owed: bn(0), upCount: 0, downCount: 0 }, 5000)).toBe("close");
  });
  it("samples only around a deadline", () => {
    expect(needsSamples(round({}), 689, 300, 10)).toBe(false);
    expect(needsSamples(round({}), 690, 300, 10)).toBe(true);
    expect(needsSamples(round({}), 1011, 300, 10)).toBe(false);
    expect(needsSamples(round({ status: { locked: {} } }), 4500, 300, 10)).toBe(true);
  });
});

describe("dead tokens", () => {
  const bn = (n: number | bigint) => new anchor.BN(n.toString());
  const [mint, key] = [PublicKey.unique(), PublicKey.unique()];
  const SOL = 1_000_000_000n;
  const [LOCK, END] = [1000, 1000 + 3600];
  type Quote = number | "none" | "outage" | [number, number];

  /** Runs the keeper's own jobs every 10 seconds through a 1h round of a token that starts at $1. */
  async function run(quote: (ts: number) => Quote, { until = END + 3700, down = () => false }: { until?: number; down?: (ts: number) => boolean } = {}) {
    let now = LOCK;
    const account = {
      mint, duration: bn(3600), id: bn(0), status: { locked: {} }, openTs: bn(100), lockTs: bn(LOCK), endTs: bn(END), settledTs: bn(0),
      startPrice: bn(toOnChain(1)), maxMoveBps: 5000, upStake: bn(SOL), downStake: bn(SOL), upAtRisk: bn(SOL), downAtRisk: bn(SOL), upCount: 1, downCount: 1, owed: bn(2n * SOL),
    };
    const ended: { how: "settled" | "refunded"; price: bigint; at: number }[] = [];
    const finish = (how: "settled" | "refunded", price: bigint) => ended.push({ how, price, at: now });
    const chain = {
      now: async () => now, signer: { publicKey: key },
      rounds: async (status: string) => (status === "locked" && !ended.length ? [{ key, account }] : []),
      boostVault: async () => ({ currentEpoch: bn(0) }), send: async () => "",
      ix: { settleRound: async (_: unknown, __: unknown, ___: unknown, price: bigint) => finish("settled", price), cancelRound: async () => finish("refunded", 0n) },
    };
    const requests: number[] = [];
    const market = {
      majors: [], prices: async (mints: string[]): Promise<Feed> => {
        requests.push(now);
        const q = quote(now);
        if (q === "outage") throw new Error("HTTP 503");
        const [m] = mints;
        const none = { solUsd: 100, agreed: new Map(), rejected: [{ mint: m }] };
        if (q === "none") return none;
        if (typeof q === "number") return { ...none, agreed: new Map([[m, q]]), rejected: [] };
        return { ...none, rejected: [{ mint: m, price: { usd: q[0], source: "Jupiter" }, reference: q[1] }] };
      },
    };
    const cfg = { twapWindow: 300, sampleSeconds: 10, watchSeconds: 10, fallingSeconds: 5, concurrency: 1, retentionDays: 30, callTrackingSeconds: 1, maxTracked: 1, minLiquidityUsd: 1, expiries: EXPIRIES };
    const keeper = new Keeper(chain as never, new SampleStore(":memory:"), new HoldingStore(":memory:"), market as never,
      new TokenStore(":memory:"), new VolumeStore(":memory:"), cfg as never);
    // The usual passes every 10 seconds, and the one for falling tokens every 5.
    for (; now <= until && !ended.length; now += 5) {
      if (down(now)) continue;
      if (now % 10 === 0) {
        await keeper.advanceRounds();
        await keeper.sample().catch(() => {});
      }
      await keeper.sampleFalling().catch(() => {});
    }
    return { end: ended[0], requests };
  }

  it("a token that rugs to ~0 mid-round and has no price 10 seconds later pays Down in full", async () => {
    const { end } = await run((ts) => (ts < 2000 ? 1 : ts < 2010 ? 0.0001 : "none"));
    expect(end).toMatchObject({ how: "settled", price: toOnChain(0.0001) });
    // After the round, and one more window for the price to come back. Long before anyone could refund it.
    expect(end.at).toBe(END + 300);
    for (const cap of [200, 5000, 10_000]) {
      const f = moveFactor(toOnChain(1), end.price, cap);
      expect(lossOf(SOL, f)).toBe(SOL);
      expect(winOf(SOL, SOL, SOL, f)).toBe(SOL);
    }
  });
  it("counts sources that disagree as a pool drains, if both are down more than 90%", async () => {
    expect((await run((ts) => (ts < 2000 ? 1 : ts < 2100 ? [0.001, 0.05] : "none"))).end).toMatchObject({ how: "settled", price: toOnChain(0.05) });
    expect((await run((ts) => (ts < 2000 ? 1 : ts < 2100 ? [0.001, 0.8] : "none"))).end.how).toBe("refunded");
  });
  it("settles a collapsed token even if the source then goes down, or the keeper does until after the refund delay", async () => {
    const rug = (ts: number) => (ts < 2000 ? 1 : ts < 2100 ? 0.01 : "outage" as const);
    expect((await run(rug)).end.how).toBe("settled");
    expect((await run(rug, { down: (ts) => ts > 2200 && ts < END + 3650 })).end.how).toBe("settled");
  });
  it("refunds when the price wasn't collapsing: an outage, or a fall of 90% or less", async () => {
    expect((await run((ts) => (ts < 2000 ? 1 : "outage"))).end).toMatchObject({ how: "refunded", at: END + 3600 });
    expect((await run((ts) => (ts < 2000 ? 1 : "none"))).end.how).toBe("refunded");
    expect((await run((ts) => (ts < 2000 ? 1 : ts < 2100 ? 0.11 : "none"))).end.how).toBe("refunded");
  });
  it("refunds when the fall was a glitch, or the price came back", async () => {
    expect((await run((ts) => (ts < 2000 ? 1 : ts === 2000 ? 0.01 : "none"))).end.how).toBe("refunded");
    expect((await run((ts) => (ts < 2000 ? 1 : ts < 2100 ? 0.01 : ts < 2200 ? 0.5 : "none"))).end.how).toBe("refunded");
    expect((await run((ts) => (ts < 2000 ? 1 : ts < 2100 ? 0.01 : ts < END + 60 ? "outage" : 0.5))).end.how).toBe("refunded");
  });
  it("uses the ordinary TWAP whenever there is one", async () => {
    expect((await run((ts) => (ts < 2000 ? 1 : 0.02))).end).toMatchObject({ how: "settled", price: toOnChain(0.02), at: END });
    expect((await run(() => 1.5)).end).toMatchObject({ how: "settled", price: toOnChain(1.5), at: END });
  });
  it("asks for prices every 10 seconds between deadlines, every 5 while a token is down over 50%, and no more once it's dead", async () => {
    const { requests } = await run((ts) => (ts < 2000 ? 1 : ts < 2100 ? 0.4 : ts < 2200 ? 0.0001 : "none"), { until: 4000 });
    expect(requests.filter((ts) => ts >= 1100 && ts < 1900).length).toBe(80);
    expect(requests.filter((ts) => ts >= 2000 && ts < 2100 && ts % 10 === 5).length).toBe(10);
    expect(requests.filter((ts) => ts >= 2300 && ts < 3800).length).toBe(150);
  });
});

describe("fee swaps", () => {
  it("splits into equal chunks that add up exactly", () => {
    expect(split(10n, 3)).toEqual([3n, 3n, 4n]);
    expect(split(6n, 1)).toEqual([6n]);
    expect(split(2n, 6)).toEqual([2n]);
    expect(split(0n, 6)).toEqual([]);
    expect(split(-5n, 6)).toEqual([]);
    expect(split(1_234_567_891n, 7).reduce((a, b) => a + b)).toBe(1_234_567_891n);
  });
  it("accepts quotes within 1% and refuses the rest", () => {
    const quote = (over = {}) => ({ outAmount: "1000000", otherAmountThreshold: "990000", slippageBps: 100, priceImpactPct: "0.004", ...over });
    expect(() => checkQuote(quote())).not.toThrow();
    expect(() => checkQuote(quote({ priceImpactPct: "-0.002" }))).not.toThrow();
    expect(() => checkQuote(quote({ slippageBps: 101 }))).toThrow("slippage");
    expect(() => checkQuote(quote({ otherAmountThreshold: "970000" }))).toThrow("minimum output");
    expect(() => checkQuote(quote({ outAmount: "0", otherAmountThreshold: "0" }))).toThrow();
    expect(() => checkQuote(quote({ priceImpactPct: "0.0101" }))).toThrow("impact");
    expect(() => checkQuote(quote({ priceImpactPct: "oops" }))).toThrow("impact");
  });
});

describe("24h $WIG minimum", () => {
  const H = 3600;
  const now = 100 * H;
  /** Snapshots at every hour from 24h ago to now, with the balance `at(hoursAgo)`. */
  const hourly = (at: (hoursAgo: number) => bigint, from = 24): Snapshot[] =>
    Array.from({ length: from + 1 }, (_, i) => from - i).map((ago) => {
      const held = at(ago);
      return { ts: now - ago * H, balances: new Map(held ? [["a", held]] : []) };
    });
  const run = (s: Snapshot[]) => minimums(s, now, 24 * H, H);

  it("takes the lowest balance in the window", () => {
    expect(run(hourly((ago) => (ago === 7 ? 40n : 100n)))).toEqual({ complete: true, min: new Map([["a", 40n]]) });
  });

  it("counts a missing wallet as zero, so buying or selling inside the window gives nothing", () => {
    expect(run(hourly((ago) => (ago > 23 ? 0n : 100n))).min.get("a") ?? 0n).toBe(0n);
    expect(run(hourly((ago) => (ago === 3 ? 0n : 100n))).min.get("a")).toBe(0n);
  });

  it("ignores dips from before the window", () => {
    expect(run(hourly((ago) => (ago > 24 ? 1n : 100n), 30)).min.get("a")).toBe(100n);
  });

  it("uses the last snapshot from before the window when none falls on its start", () => {
    const shifted = hourly((ago) => (ago === 24 ? 5n : 100n)).map((s) => ({ ...s, ts: s.ts - 600 }));
    expect(run(shifted)).toEqual({ complete: true, min: new Map([["a", 5n]]) });
  });

  it("is incomplete with short history or a long hole", () => {
    expect(run(hourly(() => 100n, 23)).complete).toBe(false);
    expect(run(hourly(() => 100n).filter((s) => s.ts < now - 10 * H || s.ts > now - 5 * H)).complete).toBe(false);
    expect(run([]).complete).toBe(false);
  });

  it("posts new wallets over the threshold, changes and closures", () => {
    const min = new Map([["new", 50n], ["dust", 9n], ["up", 30n], ["same", 5n], ["busy", 0n]]);
    const posted = new Map([["up", { amount: 20n, used: 0n }], ["same", { amount: 5n, used: 0n }], ["gone", { amount: 7n, used: 0n }], ["busy", { amount: 7n, used: 3n }]]);
    expect(changes({ complete: true, min }, posted, 10n)).toEqual([
      { user: "up", amount: 30n, close: false }, { user: "gone", amount: 0n, close: true },
      { user: "busy", amount: 0n, close: false }, { user: "new", amount: 50n, close: false },
    ]);
  });

  it("with incomplete history, only ever lowers holdings", () => {
    const min = new Map([["new", 50n], ["up", 30n], ["down", 5n]]);
    const posted = new Map([["up", { amount: 20n, used: 0n }], ["down", { amount: 20n, used: 0n }]]);
    expect(changes({ complete: false, min }, posted, 0n)).toEqual([{ user: "down", amount: 5n, close: false }]);
  });

  it("stores and prunes snapshots, including empty ones", () => {
    const store = new HoldingStore(":memory:");
    expect(store.latest("m")).toBeNull();
    store.add("m", { ts: 1, balances: new Map([["a", 2n ** 60n]]) });
    store.add("m", { ts: 2, balances: new Map() });
    expect(store.latest("m")).toBe(2);
    expect(store.all("m")).toEqual([{ ts: 1, balances: new Map([["a", 2n ** 60n]]) }, { ts: 2, balances: new Map() }]);
    store.prune(2);
    expect(store.all("m").map((s) => s.ts)).toEqual([2]);
  });
});

describe("confirming transactions", () => {
  type Reply = null | "429" | { err?: unknown; confirmationStatus?: string };
  const rpc = (replies: Reply[], height = 0) => ({
    getSignatureStatuses: async () => {
      const r = replies.length > 1 ? replies.shift()! : replies[0];
      if (r === "429") throw new Error("429 Too Many Requests");
      return { value: [r] };
    },
    getBlockHeight: async () => height,
  }) as unknown as Parameters<typeof confirm>[0];

  it("rides out rate limits until the transaction lands", async () => {
    await confirm(rpc(["429", null, "429", { confirmationStatus: "confirmed" }]), "sig", 100);
  });
  it("reports failed and expired transactions", async () => {
    await expect(confirm(rpc([{ err: { Custom: 1 } }]), "sig", 100)).rejects.toThrow('sig failed: {"Custom":1}');
    await expect(confirm(rpc([null], 101), "sig", 100)).rejects.toThrow("block height exceeded");
  });
});

it("paces requests", async () => {
  const real = globalThis.fetch;
  const at: number[] = [];
  globalThis.fetch = (async () => { at.push(Date.now()); return new Response("ok"); }) as typeof fetch;
  try {
    const paced = pacedFetch(20);
    await Promise.all(Array.from({ length: 5 }, () => paced("http://x")));
  } finally {
    globalThis.fetch = real;
  }
  expect(at[4] - at[0]).toBeGreaterThanOrEqual(190);
});

it("holds every request back after a rate limit", async () => {
  const real = globalThis.fetch;
  const at: number[] = [];
  globalThis.fetch = (async () => {
    at.push(Date.now());
    return at.length === 1 ? new Response("", { status: 429, headers: { "retry-after": "1" } }) : new Response("ok");
  }) as typeof fetch;
  try {
    const paced = pacedFetch(1000);
    const first = paced("http://x");
    await new Promise((r) => setTimeout(r, 50));
    const [a, b] = await Promise.all([first, paced("http://x")]);
    expect([a.status, b.status]).toEqual([200, 200]);
  } finally {
    globalThis.fetch = real;
  }
  expect(at.length).toBe(3);
  expect(at[1] - at[0]).toBeGreaterThanOrEqual(990);
});
