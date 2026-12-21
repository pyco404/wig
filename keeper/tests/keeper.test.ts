import { confirm } from "@wig/client";
import { pacedFetch } from "../src/http";
import { changes, HoldingStore, minimums, type Snapshot } from "../src/holdings";
import * as anchor from "@coral-xyz/anchor";
import type { RoundAccount } from "@wig/client";
import { describe, expect, it } from "vitest";
import { deepestPoolPrices } from "../src/dexscreener";
import { divergence, vet } from "../src/feed";
import type { JupiterToken } from "../src/jupiter";
import { needsSamples, nextAction } from "../src/lifecycle";
import { eligible } from "../src/listing";
import { split } from "../src/distributor";
import { checkQuote } from "../src/swap";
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
  const pair = (address: string, priceUsd: string, usd: number, chainId = "solana") => ({ chainId, baseToken: { address }, priceUsd, liquidity: { usd } });
  it("uses the deepest Solana pool on any DEX as the reference", () => {
    const m = deepestPoolPrices([pair("a", "1", 10), pair("a", "2", 99), pair("a", "3", 50), pair("b", "7", 1), pair("a", "9", 1e9, "base"), pair("c", "0", 5)]);
    expect([...m]).toEqual([["a", 2], ["b", 7]]);
  });
  it("keeps Jupiter's own price within 10%, and drops the rest", () => {
    const jupiter = new Map([["ok", 1.09], ["edge", 0.91], ["far", 1.11], ["alone", 1]]);
    const pools = new Map([["ok", 1], ["edge", 1], ["far", 1], ["missing", 1]]);
    const r = vet(["ok", "edge", "far", "alone", "missing"], jupiter, pools, 0.1);
    expect([...r.agreed]).toEqual([["ok", 1.09], ["edge", 0.91]]);
    expect(r.rejected.map((x) => x.mint)).toEqual(["far", "alone", "missing"]);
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

describe("listing filter", () => {
  const now = 1_800_000_000;
  const DAY_MIN = 24 * 60;
  const token = (over: Partial<JupiterToken>, ageMin = 60): JupiterToken => ({
    id: "x", symbol: "X", decimals: 6, liquidity: 6000,
    firstPool: { createdAt: new Date((now - ageMin * 60) * 1000).toISOString() }, ...over,
  });
  const run = (...t: JupiterToken[]) =>
    eligible(t, 100, now, { minAgeMinutes: 30, maxAgeDays: 30, minLiquiditySol: 50 }).map((x) => x.id);
  it("needs 30 minutes, at most 30 days and 50 SOL", () => {
    expect(run(token({ id: "ok" }), token({ id: "young" }, 29), token({ id: "thin", liquidity: 4999 }),
      token({ id: "edge", liquidity: 5000 }, 30), token({ id: "month" }, 30 * DAY_MIN), token({ id: "old" }, 30 * DAY_MIN + 1),
      token({ id: "ageless", firstPool: undefined }))).toEqual(["ok", "edge", "month"]);
  });
  it("accepts any launchpad or none", () => {
    expect(run(token({ id: "pump", launchpad: "pump.fun" }), token({ id: "ray", launchpad: "raydium-launchlab" }),
      token({ id: "met", launchpad: "met-dbc" }), token({ id: "none" }))).toEqual(["pump", "ray", "met", "none"]);
  });
  it("puts the busiest first", () => {
    const vol = (id: string, v: number) => token({ id, stats1h: { buyVolume: v, sellVolume: v } });
    expect(run(vol("a", 1), vol("b", 3), vol("c", 2))).toEqual(["b", "c", "a"]);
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
