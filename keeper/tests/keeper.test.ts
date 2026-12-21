import * as anchor from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import type { RoundAccount } from "@wig/client";
import { describe, expect, it } from "vitest";
import type { JupiterToken } from "../src/jupiter";
import { needsSamples, nextAction } from "../src/lifecycle";
import { eligible } from "../src/listing";
import { curvePrice, parsePool, poolPrice } from "../src/pump";
import { combine, SampleStore, toOnChain, twap } from "../src/twap";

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

describe("combine", () => {
  it("averages sources that agree", () => expect(combine([1, 1.02], 0.05)).toBeCloseTo(1.01));
  it("rejects disagreement, missing or bad prices", () => {
    expect(combine([1, 1.1], 0.05)).toBeNull();
    expect(combine([1, undefined], 0.05)).toBeNull();
    expect(combine([1, 0], 0.05)).toBeNull();
    expect(combine([NaN, 1], 0.05)).toBeNull();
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

describe("listing filter", () => {
  const now = 1_800_000_000;
  const token = (over: Partial<JupiterToken>, ageMin = 60): JupiterToken => ({
    id: "x", symbol: "X", decimals: 6, launchpad: "pump.fun", liquidity: 6000,
    firstPool: { createdAt: new Date((now - ageMin * 60) * 1000).toISOString() }, ...over,
  });
  const run = (...t: JupiterToken[]) => eligible(t, 100, now, { minAgeMinutes: 30, minLiquiditySol: 50 }).map((x) => x.id);
  it("needs 30 minutes, 50 SOL and pump.fun", () => {
    expect(run(token({ id: "ok" }), token({ id: "young" }, 29), token({ id: "thin", liquidity: 4999 }),
      token({ id: "other", launchpad: "letsbonk.fun" }), token({ id: "edge", liquidity: 5000 }, 30))).toEqual(["ok", "edge"]);
  });
  it("puts the busiest first", () => {
    const vol = (id: string, v: number) => token({ id, stats1h: { buyVolume: v, sellVolume: v } });
    expect(run(vol("a", 1), vol("b", 3), vol("c", 2))).toEqual(["b", "c", "a"]);
  });
});

describe("pump.fun accounts", () => {
  const wsol = new PublicKey("So11111111111111111111111111111111111111112");
  const [mint, base, quote] = [1, 2, 3].map((n) => new PublicKey(Buffer.alloc(32, n)));
  const pool = (len: number, quoteMint = wsol, virtual = 0n) => {
    const d = Buffer.alloc(len);
    mint.toBuffer().copy(d, 43);
    quoteMint.toBuffer().copy(d, 75);
    base.toBuffer().copy(d, 139);
    quote.toBuffer().copy(d, 171);
    if (len >= 261) d.writeBigUInt64LE(virtual, 245);
    return d;
  };
  it("adds virtual quote reserves to the pool price", () => {
    const p = parsePool(pool(301, wsol, 5_000_000_000n), mint)!;
    expect(p.base.equals(base) && p.quote.equals(quote)).toBe(true);
    expect(poolPrice(p, 100_000_000n, 95_000_000_000n, 6)).toBeCloseTo(1, 12);
  });
  it("handles old pools, and refuses other quotes and mints", () => {
    expect(parsePool(pool(211), mint)!.virtualQuote).toBe(0n);
    expect(parsePool(pool(301, base), mint)).toBeNull();
    expect(parsePool(pool(301), base)).toBeNull();
  });
  it("prices a live curve and ignores a completed one", () => {
    const d = Buffer.alloc(151);
    d.writeBigUInt64LE(1_000_000_000_000n, 8);
    d.writeBigUInt64LE(30_000_000_000n, 16);
    expect(curvePrice(d, 6)).toBeCloseTo(0.00003, 12);
    d[48] = 1;
    expect(curvePrice(d, 6)).toBeNull();
  });
});

describe("round actions", () => {
  const bn = (n: number) => new anchor.BN(n);
  const DAY = 86400;
  const round = (over: object) => ({
    status: { open: {} }, lockTs: bn(1000), endTs: bn(4600), settledTs: bn(0), upAtRisk: bn(1), downAtRisk: bn(1),
    owed: bn(2), upCount: 1, downCount: 1, ...over,
  }) as unknown as RoundAccount;
  const act = (over: object, now: number) => nextAction(round(over), now, 30 * DAY);
  it("open", () => {
    expect(act({}, 999)).toBe("none");
    expect(act({}, 1000)).toBe("lock");
    expect(act({ downAtRisk: bn(0) }, 1000)).toBe("cancel");
    expect(act({}, 4600)).toBe("none");
    expect(act({}, 1000 + DAY)).toBe("cancel");
  });
  it("locked", () => {
    const locked = { status: { locked: {} } };
    expect(act(locked, 4599)).toBe("none");
    expect(act(locked, 4600)).toBe("settle");
    expect(act(locked, 4600 + DAY)).toBe("cancel");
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
