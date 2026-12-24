import { shown, units } from "../src/treasury";
import { confirm } from "@wig/client";
import { Keeper } from "../src/keeper";
import type { Feed } from "../src/feed";
import { pacedFetch } from "../src/http";
import { changes, HoldingStore, minimums, type Snapshot } from "../src/holdings";
import * as anchor from "@coral-xyz/anchor";
import { describe, expect, it } from "vitest";
import { byDepth, doubtful, type Pair } from "../src/dexscreener";
import { divergence, vet } from "../src/feed";
import type { JupiterToken } from "../src/jupiter";
import { isLiquid, isStable, shortlist, suspect, trackedSet } from "../src/listing";
import { curveUsd, decodeCurve, reserveUsd } from "../src/curves";
import { identify, LAUNCHLAB_PROGRAM, DBC_PROGRAM, PUMP_PROGRAM, ETCHY_PROGRAM } from "../src/launchpads";
import { readMint } from "../src/mainnet";
import { MAJORS, readPyth } from "../src/majors";
import { deepestPool } from "../src/market";
import { TokenStore, toPublic, type TokenRow } from "../src/tokens";
import { readCall, serveApi } from "../src/api";
import { checkPayoutLimits } from "../src/config";
import { OddsStore } from "../src/odds-store";
import { PriceHistory } from "../src/history";
import type { Outcome } from "../src/odds";
import { PublicKey } from "@solana/web3.js";
import { SampleStore, toOnChain, twap } from "../src/twap";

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
    mcap: 1_000_000, circSupply: 1e8, audit: { mintAuthorityDisabled: true },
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
  it("leaves out market caps that can't be trusted, and says why", () => {
    const r = shortlist([token("ok"), token("usff", { liquidity: 2_890_000, mcap: 8.06e9 }), token("edge", { mcap: 5_000_000 }),
      token("nosupply", { circSupply: undefined }), token("mintable", { audit: { mintAuthorityDisabled: false } })],
    now, { minAgeMinutes: 30, maxAgeDays: 30, minLiquidityUsd: 8000, establishedLiquidityUsd: 500_000, establishedVolumeUsd: 250_000 });
    expect(r.fresh.map((x) => x.id)).toEqual(["ok", "edge"]);
    expect(r.flagged.map((f) => [f.token.id, f.reason])).toEqual([
      ["usff", "market cap 2789x its liquidity"],
      ["nosupply", "market cap from unverified supply: no circulating supply"],
      ["mintable", "market cap from unverified supply: more can still be minted"],
    ]);
    expect(suspect(token("x", { liquidity: 10_000, mcap: 5_000_001 }))).toBe("market cap 500x its liquidity");
  });
  it("keeps flagged tokens for review, and reports only new ones", () => {
    const store = new TokenStore(":memory:");
    const row = { mint: "m1", symbol: "USFF", reason: "market cap 2789x its liquidity", mcapUsd: 8.06e9, liquidityUsd: 2.89e6 };
    expect(store.flag([row], 100)).toEqual(["m1"]);
    expect(store.flag([row, { ...row, mint: "m2" }], 200)).toEqual(["m2"]);
    expect(store.flagged().find((f) => f.mint === "m1")).toMatchObject({ symbol: "USFF", first_seen: 100, last_seen: 200, mcap_usd: 8.06e9 });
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
  const row: TokenRow = { mint: "m", category: "new", launchpad: "stonkfun", via: "program", quoteMint: "q", quoteSymbol: "NVDAx", curve: null, liquidityUsd: 9000, listed: false, created: 1_700_000_000 };
  it("keeps rows, listings, call times and the automatic list", () => {
    const s = new TokenStore(":memory:");
    s.put(row);
    s.setListed(["m"]);
    expect(s.all().get("m")).toEqual({ ...row, listed: true });
    expect(s.ageHours("m", 1_700_000_000 + 7200)).toBe(2);
    expect(s.ageHours("unknown", 1_700_000_000)).toBeNull();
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
  it("only accepts well-formed call requests", () => {
    const wsol = "So11111111111111111111111111111111111111112";
    const good = { mint: wsol, user: wsol, hours: 4, side: "up", target: 0.0012, stake: "100000000", risk: 25 };
    expect(readCall(good)).toMatchObject({ hours: 4, target: 0.0012, stake: 100_000_000n, risk: 25 });
    for (const bad of [{ mint: "x" }, { hours: 3 }, { hours: 48 }, { side: "sideways" }, { target: 0 }, { target: -1 }, { target: "abc" }, { target: 1e10 },
      { stake: "-1" }, { stake: "1.5" }, { risk: 101 }, { risk: 7 }, { risk: "abc" }]) {
      expect(() => readCall({ ...good, ...bad })).toThrow();
    }
  });
  it("needs the token for everything but the health check, once one is set", async () => {
    const tokens = new TokenStore(":memory:");
    const server = serveApi({ tokens, odds: null as never, funding: null as never, chain: null as never, keeper: null as never }, 0, "127.0.0.1", "s3cret");
    await new Promise((r) => server.once("listening", r));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    try {
      expect((await fetch(`${base}/health`)).status).toBe(200);
      expect((await fetch(`${base}/tokens`)).status).toBe(401);
      expect((await fetch(`${base}/tokens`, { headers: { authorization: "Bearer wrong!" } })).status).toBe(401);
      expect(await (await fetch(`${base}/tokens`, { headers: { authorization: "Bearer s3cret" } })).json()).toEqual([]);
    } finally {
      server.close();
    }
  });
});

describe("calls", () => {
  const bn = (n: number | bigint) => new anchor.BN(n.toString());
  const [mint, key, user] = [PublicKey.unique(), PublicKey.unique(), PublicKey.unique()];
  const SOL = 1_000_000_000n;
  const [PLACED, DEADLINE] = [1000, 1000 + 3600];
  type Quote = number | "none" | "outage" | [number, number];

  /**
   * Runs the keeper's own jobs every 5 seconds through a 1h call on a token that starts at $1: risk 50% of 1 SOL at 3x.
   * `traded`: whether the caller has traded the token by then.
   */
  async function run(quote: (ts: number) => Quote, o: { side?: "up" | "down"; target?: number; until?: number; traded?: (ts: number) => boolean } = {}) {
    const { side = "up", target = 1.5, until = DEADLINE + 600, traded = () => false } = o;
    let now = PLACED;
    const account = {
      user, mint, side: { [side]: {} }, nonce: bn(7), entryPrice: bn(toOnChain(1)), targetPrice: bn(toOnChain(target)), placedTs: bn(PLACED),
      deadlineTs: bn(DEADLINE), stake: bn(SOL), atRisk: bn(SOL / 2n), payout: bn((3n * SOL) / 2n), capacityReleased: true, chanceBps: 2500, multiplierBps: 30_000,
    };
    const ended: { outcome: Record<string, { hitTs?: number }>; at: number }[] = [];
    const chain = {
      now: async () => now, signer: { publicKey: key },
      calls: async (status: string) => (status === "open" && !ended.length ? [{ key, account }] : []),
      boostVault: async () => ({ currentEpoch: bn(0) }), house: async () => ({ params: { minHitDelay: bn(900) } }), send: async () => "",
      ix: { settleCall: async (_: unknown, __: unknown, ___: unknown, outcome: Record<string, { hitTs?: number }>) => ended.push({ outcome, at: now }) },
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
    const cfg = { sampleSeconds: 10, twapWindow: 300, maxGapSeconds: 600, deadAfterSeconds: 60, fallingSeconds: 5, concurrency: 1, voidCheckSeconds: 300 };
    const odds = new OddsStore(":memory:");
    const samples = new SampleStore(":memory:");
    const keeper = new Keeper({
      chain: chain as never, samples, market: market as never, odds, tokens: new TokenStore(":memory:"), holdings: new HoldingStore(":memory:"),
      history: null as never, holders: null as never, funding: null as never, clock: () => now,
      trades: { traded: async () => traded(now) },
    }, cfg as never);
    // Calls and their prices every 10 seconds, and falling tokens every 5.
    for (; now <= until && !ended.length; now += 5) {
      if (now % 10 === 0) {
        await keeper.settleCalls();
        await keeper.sampleOpen().catch(() => {});
      }
      await keeper.sampleFalling().catch(() => {});
    }
    return { end: ended[0], requests, results: odds.results(user.toBase58()) };
  }

  it("hits once the 5-minute TWAP reaches the target, and logs it", async () => {
    const { end, results } = await run((ts) => (ts < 2000 ? 1 : 1.6));
    // Settled on the pass after the sample that reached it.
    expect(end).toEqual({ outcome: { hit: { hitTs: 2250 } }, at: 2260 });
    expect(results).toMatchObject([{ status: "hit", hitTs: 2250, paid: String(SOL / 2n + (3n * SOL) / 2n), chanceBps: 2500 }]);
  });
  it("counts a hit only from 15 minutes after the call", async () => {
    expect((await run((ts) => (ts < 1100 ? 1 : 1.6))).end.outcome).toEqual({ hit: { hitTs: PLACED + 900 } });
  });
  it("misses at the deadline when the target is never reached", async () => {
    const { end, results } = await run((ts) => (ts < 2000 ? 1 : 1.49));
    expect(end).toEqual({ outcome: { miss: {} }, at: DEADLINE + 10 });
    expect(results[0]).toMatchObject({ status: "miss", paid: String(SOL / 2n) });
  });
  it("a Down call hits when the token rugs and its price stops; an Up call misses at the deadline", async () => {
    const rug = (ts: number) => (ts < 2000 ? 1 : ts < 2020 ? 0.0001 : "none" as const);
    expect(await run(rug, { side: "down", target: 0.8 }).then((r) => r.end)).toEqual({ outcome: { hit: { hitTs: 2000 } }, at: 2080 });
    expect(await run(rug).then((r) => r.end)).toEqual({ outcome: { miss: {} }, at: DEADLINE });
  });
  it("a rug in the first 15 minutes counts from then", async () => {
    const rug = (ts: number) => (ts < 1200 ? 1 : ts < 1220 ? 0.0001 : "none" as const);
    expect((await run(rug, { side: "down", target: 0.8 })).end.outcome).toEqual({ hit: { hitTs: PLACED + 900 } });
  });
  it("counts sources that disagree as a pool drains, if both are down more than 90%", async () => {
    const drain = (ref: number) => (ts: number): Quote => (ts < 2000 ? 1 : ts < 2100 ? [0.001, ref] : "none");
    expect((await run(drain(0.05), { side: "down", target: 0.8 })).end.outcome).toHaveProperty("hit");
    expect((await run(drain(0.8), { side: "down", target: 0.5 })).end.outcome).toEqual({ refund: {} });
  });
  it("refunds when prices go missing without a collapse", async () => {
    expect((await run((ts) => (ts < 2000 ? 1 : "outage"))).end).toEqual({ outcome: { refund: {} }, at: DEADLINE + 10 });
    expect((await run((ts) => (ts < 2000 ? 1 : ts < 2100 ? 0.11 : "none"), { side: "down", target: 0.05 })).end.outcome).toEqual({ refund: {} });
  });
  it("still hits after an outage if the target was reached before it", async () => {
    expect((await run((ts) => (ts < 2000 ? 1 : ts < 2400 ? 1.6 : "outage"))).end.outcome).toEqual({ hit: { hitTs: 2250 } });
  });
  it("voids the call when the caller trades its token, checked every 5 minutes", async () => {
    const { end, results } = await run(() => 1, { traded: (ts) => ts >= 1500 });
    expect(end).toEqual({ outcome: { void: {} }, at: 1600 });
    expect(results[0]).toMatchObject({ status: "void", paid: String(SOL) });
  });
  it("asks for prices every 10 seconds, every 5 while the token is down over 50%", async () => {
    const { requests } = await run((ts) => (ts < 2000 ? 1 : ts < 2100 ? 0.4 : 1), { until: 2500 });
    expect(requests.filter((ts) => ts >= 1100 && ts < 1900).length).toBe(80);
    expect(requests.filter((ts) => ts >= 2010 && ts < 2100 && ts % 10 === 5).length).toBe(9);
  });
});

describe("mainnet payout limits", () => {
  const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d", DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
  const limits = (maxPayoutBps: number, maxTokenDailyBps: number) => ({ maxPayoutBps, maxTokenDailyBps });
  it("refuses more than 1% per call or 3% per token a day on mainnet, and allows 10% of each on devnet", () => {
    expect(() => checkPayoutLimits(MAINNET, limits(1_000, 300))).toThrow(/one call .* at most 1%/i);
    expect(() => checkPayoutLimits(MAINNET, limits(101, 300))).toThrow();
    expect(() => checkPayoutLimits(MAINNET, limits(100, 1_000))).toThrow(/one token .* at most 3%/i);
    expect(() => checkPayoutLimits(MAINNET, limits(100, 301))).toThrow();
    expect(() => checkPayoutLimits(MAINNET, limits(100, 300))).not.toThrow();
    expect(() => checkPayoutLimits(DEVNET, limits(1_000, 1_000))).not.toThrow();
  });
});

describe("pricing young tokens", () => {
  const mint = PublicKey.unique().toBase58();
  const HOUR = 3600, now = 1000 * HOUR;

  /** A keeper whose only token was born `age` seconds ago, wobbling 3% every 5 minutes, with a young-token odds table. */
  async function keeperFor(age: number) {
    const samples = new SampleStore(":memory:");
    const bars = (from: number, to: number) => {
      const out = [];
      for (let ts = Math.max(from, now - age) + 300 - ((Math.max(from, now - age)) % 300); ts <= to; ts += 300) out.push({ ts, price: 1 + 0.03 * Math.sin(ts / 300) });
      return out;
    };
    const history = new PriceHistory(":memory:", samples, async (_m, from, to) => bars(from, to));
    const odds = new OddsStore(":memory:");
    const fake: (Outcome & { open: number })[] = [];
    for (const hours of [1, 2, 4, 6, 12, 24]) for (const dir of ["up", "down"] as const) for (let i = 0; i < 2000; i++)
      fake.push({ tier: "young", dir, hours, token: `t${i % 10}`, reach: (i % 100) / 25, open: i * 3600 });
    odds.addOutcomes(fake, "backfill");
    odds.rebuild(0, now);
    const token = { mint, category: "new", launchpad: "pumpfun", via: "program", quoteMint: null, quoteSymbol: null, curve: null, liquidityUsd: 1e6, listed: true };
    const params = { maxPayoutBps: 100, maxTokenOpenBps: 500, maxTotalOpenBps: 3000, maxTokenDailyBps: 300, maxMultiplierBps: 150_000, paused: false };
    const keeper = new Keeper({
      chain: { vault: async () => ({ house: { params, openLiability: new anchor.BN(0) }, capital: 100n * 10n ** 9n }), exposures: async () => [null] } as never,
      samples, history, odds, tokens: new TokenStore(":memory:"), holdings: null as never, holders: null as never, funding: null as never, trades: null as never,
      supply: async () => 1e9, clock: () => now,
      market: { majors: [], check: async () => ({ ok: true, token }), prices: async () => ({ solUsd: 100, agreed: new Map([[mint, 1]]), rejected: [] }) } as never,
    }, { callMinLiquidityUsd: 20_000, minMarketCapUsd: 100_000 } as never);
    // The first ask starts the backfill, which finds where the token's history begins. Prices aren't cached; odds are.
    await keeper.price({ mint: new PublicKey(mint), side: "up", hours: 1, target: 1.01 });
    await new Promise((r) => setTimeout(r, 20));
    return keeper;
  }

  it("waits for an hour of price history", async () => {
    expect(await (await keeperFor(HOUR)).odds(mint)).toEqual({ error: "It has 55 minutes of price history. Calls open once it has 1 hour of it." });
  });
  it("then quotes from the young-token bucket, capped at 0.25% of the vault", async () => {
    const odds = await (await keeperFor(5 * HOUR)).odds(mint);
    if ("error" in odds) throw new Error(odds.error);
    expect(odds).toMatchObject({ tier: "young", young: true });
    const points = Object.values(odds.curves.up).flat();
    expect(points.length).toBeGreaterThan(0);
    expect(points.every((p) => BigInt(p.maxPayout) <= 250_000_000n)).toBe(true);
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

describe("treasury amounts", () => {
  it("parses decimal amounts exactly, and shows them back", () => {
    expect(units("1.5", 9)).toBe(1_500_000_000n);
    expect(units("0.000000001", 9)).toBe(1n);
    expect(units("2500000", 6)).toBe(2_500_000_000_000n);
    expect(() => units("0", 9)).toThrow("above zero");
    expect(() => units("1.0000001", 6)).toThrow("at most 6 decimals");
    expect(() => units("-1", 9)).toThrow();
    expect(() => units("1e3", 9)).toThrow();
    expect(shown(1_500_000_000n, 9)).toBe("1.5");
    expect(shown(1n, 9)).toBe("0.000000001");
    expect(shown(2_000_000n, 6)).toBe("2");
  });
});
