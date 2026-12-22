import { describe, expect, it } from "vitest";
import type { Keypair, PublicKey } from "@solana/web3.js";
import { pda } from "@wig/client";
import { DAY, Env, HOUR, sol, wig } from "./env";

const M = 1_000_000; // 1M WIG is worth 1 SOL in these tests

describe("holdings", () => {
  it("only the keeper can post or close them", async () => {
    const e = await Env.create();
    const u = e.wallet();
    await e.fails("Unauthorized", u, e.ix.setHolding(u.publicKey, u.publicKey, wig(5 * M)));
    await e.fails("Unauthorized", e.admin, e.ix.setHolding(e.admin.publicKey, u.publicKey, wig(5 * M)));
    await e.hold(u, 0);
    await e.fails("Unauthorized", u, e.ix.closeHolding(u.publicKey, u.publicKey));
  });

  it("a new post replaces the amount, and closing returns the rent to the keeper", async () => {
    const e = await Env.create();
    const u = e.wallet();
    await e.hold(u, 1 * M);
    await e.hold(u, 0.5 * M);
    expect(e.holding(u).amount.toString()).toBe(wig(0.5 * M).toString());
    const before = e.balance(e.keeper.publicKey);
    await e.send(e.keeper, e.ix.closeHolding(e.keeper.publicKey, u.publicKey));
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
  const eligible = (e: Env, round: PublicKey, u: Keypair) => BigInt(e.position(round, u).eligible.toString());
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
  const release = (e: Env, by: Keypair, round: PublicKey, u: Keypair, epoch: number | null = null) =>
    e.ix.releaseCapacity(by.publicKey, round, u.publicKey, epoch);

  it("open calls together can't use more than the holding is worth", async () => {
    const { e, u, a, b } = await twoRounds();
    expect(eligible(e, a, u)).toBe(sol(0.7));
    expect(eligible(e, b, u)).toBe(sol(0.3));
    expect(e.capacity(u)).toBe(sol(1));
    const c = await e.createRound(DAY, 0, e.mint, "established");
    await e.call(u, c, "up", sol(1), 100);
    expect(eligible(e, c, u)).toBe(0n);
    expect(e.position(c, u).capacityReleased).toBe(true);
    // Without boost, it adds nothing to what winners share.
    expect(e.round(c).upWeight.toNumber()).toBe(0);
  });

  it("a claimed win keeps up to what it won, out of what's free, until its boost is claimed", async () => {
    const { e, u, rival, a, b } = await twoRounds();
    await e.call(rival, a, "down", sol(1), 100);
    await e.lock(a, 100n);
    await e.settle(a, 200n);
    // Up to the 1 SOL won, but the other call holds 0.3 of the 1 SOL the $WIG is worth.
    await e.claim(u, a);
    expect([eligible(e, a, u), e.capacity(u)]).toEqual([sol(0.7), sol(1)]);
    await e.fails("BoostPending", rival, release(e, rival, a, u));
    await e.fails("BoostPending", rival, release(e, rival, a, u, 0));
    // The other round's call already holds the rest, so a new one gets nothing.
    const next = await e.createRound(HOUR, 1);
    await e.call(u, next, "up", sol(1), 100);
    expect(eligible(e, next, u)).toBe(0n);
    await e.depositBoost(1 * M);
    await e.closeAndFund(0);
    expect(await e.claimBoost(u, a, 0)).toBeGreaterThan(0n);
    expect(e.position(a, u).capacityReleased).toBe(true);
    expect(e.capacity(u)).toBe(sol(0.3));
    expect(eligible(e, b, u)).toBe(sol(0.3));
  });

  it("a win gets only what's free when claimed, and nothing if that's nothing", async () => {
    const { e, u, rival, a } = await twoRounds();
    await e.call(rival, a, "down", sol(1), 100);
    await e.lock(a, 100n);
    await e.settle(a, 200n);
    const other = await e.createRound(HOUR, 1);
    await e.call(u, other, "up", sol(0.7), 100);
    // 0.7 of its own and 0 free: the 1 SOL win reserves 0.7.
    await e.claim(u, a);
    expect(eligible(e, a, u)).toBe(sol(0.7));
    await e.hold(u, 0.3 * M);
    const { e: f, u: v, rival: w, a: c } = await twoRounds();
    await f.call(w, c, "down", sol(1), 100);
    await f.lock(c, 100n);
    await f.settle(c, 200n);
    await f.send(f.keeper, f.ix.setWigPrice(f.keeper.publicKey, 1n));
    await f.claim(v, c);
    expect(f.position(c, v).capacityReleased).toBe(true);
    expect(eligible(f, c, v)).toBe(0n);
  });

  it("anyone can release losing and refunded calls once their round is over, but not before, and only once", async () => {
    const { e, u, rival, a, b } = await twoRounds();
    await e.fails("WrongStatus", rival, release(e, rival, a, u));
    e.setTime(e.round(b).lockTs.toNumber());
    await e.cancel(b);
    await e.cancel(a);
    await e.send(rival, release(e, rival, b, u));
    expect(e.capacity(u)).toBe(sol(0.7));
    await e.fails("AlreadyReleased", rival, release(e, rival, b, u));
    await e.send(rival, release(e, rival, a, u));
    expect(e.capacity(u)).toBe(0n);
    // Claiming afterwards still pays in full and doesn't release twice.
    expect(await e.claim(u, a)).toBe(sol(0.7));
    expect(e.capacity(u)).toBe(0n);
  });

  it("claiming a loss or a refund releases it too, and can't skip that", async () => {
    const { e, u, rival, a } = await twoRounds();
    await e.call(rival, a, "down", sol(1), 100);
    await e.lock(a, 100n);
    await e.settle(a, 50n);
    await e.fails("MissingHolding", u, e.ix.claim(u.publicKey, a, false));
    await e.claim(u, a);
    expect(e.capacity(u)).toBe(sol(0.3));
    expect(e.position(a, u).capacityReleased).toBe(true);
  });

  it("an unclaimed win is released once its boost can't be claimed any more", async () => {
    const { e, u, rival, a } = await twoRounds();
    await e.call(rival, a, "down", sol(1), 100);
    await e.lock(a, 100n);
    await e.settle(a, 200n);
    await e.depositBoost(1 * M);
    await e.closeAndFund(0);
    await e.fails("BoostPending", rival, release(e, rival, a, u, 0));
    e.advance(7 * DAY + 1);
    await e.send(rival, release(e, rival, a, u, 0));
    expect(e.capacity(u)).toBe(sol(0.3));
    // And straight away when there's no pot to claim from.
    const { e: f, u: v, rival: w, a: c } = await twoRounds();
    await f.call(w, c, "down", sol(1), 100);
    await f.lock(c, 100n);
    await f.settle(c, 200n);
    await f.claim(v, c);
    await f.closeAndFund(0);
    await f.send(w, release(f, w, c, v, 0));
    expect(f.position(c, v).capacityReleased).toBe(true);
  });

  it("works for a 100% loser whose round account is already closed", async () => {
    const { e, u, rival, a } = await twoRounds();
    await e.call(rival, a, "down", sol(1), 100);
    await e.lock(a, 100n);
    await e.settle(a, 50n);
    await e.claim(rival, a);
    await e.send(e.keeper, e.ix.closeRound(e.keeper.publicKey, a, e.keeper.publicKey));
    await e.fails("ReleaseCapacityFirst", u, e.ix.closePosition(u.publicKey, a));
    await e.send(u, release(e, u, a, u), e.ix.closePosition(u.publicKey, a));
    expect(e.capacity(u)).toBe(sol(0.3));
  });

  it("a holding in use can't be closed, and a $WIG price drop gives new calls nothing without breaking release", async () => {
    const { e, u, a } = await twoRounds();
    await e.fails("HoldingInUse", e.keeper, e.ix.closeHolding(e.keeper.publicKey, u.publicKey));
    await e.send(e.keeper, e.ix.setWigPrice(e.keeper.publicKey, 100_000_000n));
    const c = await e.createRound(DAY, 0, e.mint, "established");
    await e.call(u, c, "up", sol(1), 100);
    expect(eligible(e, c, u)).toBe(0n);
    e.setTime(e.round(a).lockTs.toNumber());
    await e.cancel(a);
    await e.claim(u, a);
    expect(e.capacity(u)).toBe(sol(0.3));
  });
});
