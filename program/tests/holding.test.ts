import type { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { pda } from "@wig/client";
import { DAY, Env, HOUR, sol, wig } from "./env";

const M = 1_000_000; // 1M WIG is worth 1 SOL in these tests
const eligible = (e: Env, r: PublicKey, u: Keypair) => BigInt(e.position(r, u).eligibleAtRisk.toString());

describe("holdings", () => {
  it("only the keeper can post or close them", async () => {
    const e = await Env.create();
    const u = e.wallet();
    await e.fails("Unauthorized", u, e.ix.setHolding(u.publicKey, u.publicKey, wig(5 * M)));
    await e.fails("Unauthorized", e.admin, e.ix.setHolding(e.admin.publicKey, u.publicKey, wig(5 * M)));
    await e.hold(u, 0);
    await e.fails("Unauthorized", u, e.ix.closeHolding(u.publicKey, u.publicKey));
  });

  it("a new post replaces the amount but keeps what open calls reserve", async () => {
    const e = await Env.create();
    const u = e.wallet();
    await e.hold(u, 1 * M);
    const round = await e.createRound();
    await e.call(u, round, "up", sol(0.6), 100);
    await e.hold(u, 2 * M);
    expect(e.holding(u).amount.toString()).toBe(wig(2 * M).toString());
    expect(e.capacity(u)).toBe(sol(0.6));
    await e.hold(u, 0.5 * M);
    const next = await e.createRound(DAY);
    await e.call(u, next, "up", sol(1), 100);
    expect(eligible(e, next, u)).toBe(0n);
  });

  it("closes only with nothing reserved, returning rent to the keeper", async () => {
    const e = await Env.create();
    const u = e.wallet();
    const close = () => e.ix.closeHolding(e.keeper.publicKey, u.publicKey);
    await e.hold(u, 1 * M);
    const round = await e.createRound();
    await e.call(u, round, "up", sol(0.6), 100);
    await e.fails("HoldingInUse", e.keeper, close());
    e.setTime(e.round(round).lockTs.toNumber());
    await e.cancel(round);
    await e.claim(u, round);
    const before = e.balance(e.keeper.publicKey);
    await e.send(e.keeper, close());
    expect(e.balance(e.keeper.publicKey)).toBeGreaterThan(before);
    expect(e.exists(pda.holding(u.publicKey))).toBe(false);
  });

  it("eight new ones fit in one keeper transaction", async () => {
    const e = await Env.create();
    const users = Array.from({ length: 8 }, () => e.wallet());
    const res = await e.send(e.keeper, ...users.map((u) => e.ix.setHolding(e.keeper.publicKey, u.publicKey, wig(1))));
    expect(Number(res.computeUnitsConsumed())).toBeLessThan(180_000);
  });
});

describe("boost capacity", () => {
  /** A user with 1 SOL of $WIG in two open rounds, risking 0.7 SOL in each. */
  async function twoRounds() {
    const e = await Env.create();
    const [u, rival] = [e.wallet(), e.wallet()];
    await e.hold(u, 1 * M);
    const [a, b] = [await e.createRound(HOUR), await e.createRound(4 * HOUR)];
    await e.call(u, a, "up", sol(0.7), 100);
    await e.call(u, b, "up", sol(0.7), 100);
    return { e, u, rival, a, b };
  }

  it("open positions together can't use more than the holding is worth", async () => {
    const { e, u, a, b } = await twoRounds();
    expect(eligible(e, a, u)).toBe(sol(0.7));
    expect(eligible(e, b, u)).toBe(sol(0.3));
    expect(e.capacity(u)).toBe(sol(1));
    const c = await e.createRound(DAY);
    await e.call(u, c, "up", sol(1), 100);
    expect(eligible(e, c, u)).toBe(0n);
    expect(e.position(c, u).capacityReleased).toBe(true);
  });

  it("claiming releases it for the next call", async () => {
    const { e, u, rival, a } = await twoRounds();
    await e.call(rival, a, "down", sol(1), 100);
    await e.lock(a, 100n);
    expect(e.capacity(u)).toBe(sol(1));
    await e.settle(a, 101n);
    await e.claim(u, a);
    expect(e.capacity(u)).toBe(sol(0.3));
    const next = await e.createRound(HOUR, 1);
    await e.call(u, next, "up", sol(5), 100);
    expect(eligible(e, next, u)).toBe(sol(0.7));
  });

  it("anyone can release it once a round settles or is cancelled, but not before, and only once", async () => {
    const { e, u, rival, a, b } = await twoRounds();
    const release = (r: PublicKey) => e.ix.releaseCapacity(rival.publicKey, r, u.publicKey);
    await e.fails("WrongStatus", rival, release(a));
    e.setTime(e.round(b).lockTs.toNumber());
    await e.cancel(b);
    await e.cancel(a);
    await e.send(rival, release(b));
    expect(e.capacity(u)).toBe(sol(0.7));
    await e.fails("AlreadyReleased", rival, release(b));
    await e.send(rival, release(a));
    expect(e.capacity(u)).toBe(0n);
    // Claiming afterwards still pays in full and doesn't release twice.
    expect(await e.claim(u, a)).toBe(sol(0.7));
    expect(e.capacity(u)).toBe(0n);
  });

  it("a claim can't skip the release", async () => {
    const { e, u, a } = await twoRounds();
    e.setTime(e.round(a).lockTs.toNumber());
    await e.cancel(a);
    await e.fails("MissingHolding", u, e.ix.claim(u.publicKey, a, false));
  });

  it("works for a 100% loser whose round account is already closed", async () => {
    const { e, u, rival, a } = await twoRounds();
    await e.call(rival, a, "down", sol(1), 100);
    await e.lock(a, 100n);
    await e.settle(a, 99n);
    await e.claim(rival, a);
    await e.send(e.keeper, e.ix.closeRound(e.keeper.publicKey, a, e.keeper.publicKey));
    await e.fails("ReleaseCapacityFirst", u, e.ix.closePosition(u.publicKey, a));
    await e.send(u, e.ix.releaseCapacity(u.publicKey, a, u.publicKey), e.ix.closePosition(u.publicKey, a));
    expect(e.capacity(u)).toBe(sol(0.3));
  });

  it("a $WIG price drop below what's reserved gives new calls nothing, without breaking release", async () => {
    const { e, u, a } = await twoRounds();
    await e.send(e.keeper, e.ix.setWigPrice(e.keeper.publicKey, 100_000_000n));
    const c = await e.createRound(DAY);
    await e.call(u, c, "up", sol(1), 100);
    expect(eligible(e, c, u)).toBe(0n);
    e.setTime(e.round(a).lockTs.toNumber());
    await e.cancel(a);
    await e.claim(u, a);
    expect(e.capacity(u)).toBe(sol(0.3));
  });
});
