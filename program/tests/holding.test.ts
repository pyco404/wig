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
  const eligible = (e: Env, call: PublicKey) => BigInt(e.call(call).eligible.toString());
  /** A user with 1 SOL of $WIG and two open calls that would each pay 0.7 SOL. */
  async function twoCalls() {
    const e = await Env.create();
    const [u, other] = [e.wallet(), e.wallet()];
    await e.hold(u, 1 * M);
    const a = await e.place(u, { stake: sol(0.35), risk: 100, multiplierBps: 20_000 });
    const b = await e.place(u, { stake: sol(0.35), risk: 100, multiplierBps: 20_000, duration: 4 * HOUR });
    return { e, u, other, a, b };
  }
  const release = (e: Env, by: Keypair, call: PublicKey, u: Keypair, epoch: number | null = null) =>
    e.ix.releaseCapacity(by.publicKey, call, u.publicKey, epoch);

  it("open calls together can't use more than the holding is worth", async () => {
    const { e, u, a, b } = await twoCalls();
    expect(eligible(e, a)).toBe(sol(0.7));
    expect(eligible(e, b)).toBe(sol(0.3));
    expect(e.capacity(u)).toBe(sol(1));
    const c = await e.place(u, { stake: sol(0.3), risk: 100, multiplierBps: 20_000 });
    expect(eligible(e, c)).toBe(0n);
    expect(e.call(c).capacityReleased).toBe(true);
  });

  it("a hit keeps what it reserved until its boost is claimed", async () => {
    const { e, u, other, a, b } = await twoCalls();
    await e.hit(a);
    expect([eligible(e, a), e.capacity(u)]).toEqual([sol(0.7), sol(1)]);
    await e.fails("BoostPending", other, release(e, other, a, u));
    await e.fails("BoostPending", other, release(e, other, a, u, 0));
    await e.depositBoost(1 * M);
    await e.closeAndFund(0);
    expect(await e.claimBoost(u, a, 0)).toBeGreaterThan(0n);
    expect(e.call(a).capacityReleased).toBe(true);
    expect(e.capacity(u)).toBe(sol(0.3));
    expect(eligible(e, b)).toBe(sol(0.3));
  });

  it("misses, refunds, voids and stale refunds release it when settled, and need the holding to", async () => {
    const { e, u, other, a, b } = await twoCalls();
    const c = await e.place(u, { stake: sol(0.1), risk: 100, multiplierBps: 20_000 });
    const d = await e.place(u, { stake: sol(0.1), risk: 100, multiplierBps: 20_000 });
    // Nothing was free for c and d.
    expect([eligible(e, c), eligible(e, d)]).toEqual([0n, 0n]);
    await e.hold(u, 2 * M);
    const f = await e.place(u, { stake: sol(0.1), risk: 100, multiplierBps: 20_000 });
    expect(eligible(e, f)).toBe(sol(0.2));
    const ref = { key: a, user: u.publicKey, mint: e.mint };
    e.advance(HOUR);
    await e.fails("MissingHolding", e.keeper, e.ix.settleCall(e.keeper.publicKey, ref, 0, { miss: {} }, false));
    await e.miss(a);
    expect(e.capacity(u)).toBe(sol(0.5));
    await e.settle(f, { void: {} });
    expect(e.capacity(u)).toBe(sol(0.3));
    e.setTime(e.call(b).deadlineTs.toNumber() + DAY);
    await e.send(other, e.ix.refundStaleCall(other.publicKey, { key: b, user: u.publicKey, mint: e.mint }, true));
    expect(e.capacity(u)).toBe(0n);
    await e.fails("AlreadyReleased", other, release(e, other, b, u));
  });

  it("can't be released while the call is open", async () => {
    const { e, u, other, a } = await twoCalls();
    await e.fails("StillOpen", other, release(e, other, a, u));
  });

  it("a hit is released once its boost can't be claimed any more, or at once when there's no pot", async () => {
    const { e, u, other, a } = await twoCalls();
    await e.hit(a);
    await e.depositBoost(1 * M);
    await e.closeAndFund(0);
    await e.fails("BoostPending", other, release(e, other, a, u, 0));
    e.advance(7 * DAY + 1);
    await e.send(other, release(e, other, a, u, 0));
    expect(e.capacity(u)).toBe(sol(0.3));
    // The call's rent can then go back to the caller.
    await e.send(other, e.ix.closeCall(other.publicKey, a, u.publicKey));

    const g = await twoCalls();
    await g.e.hit(g.a);
    await g.e.fails("ReleaseCapacityFirst", g.other, g.e.ix.closeCall(g.other.publicKey, g.a, g.u.publicKey));
    await g.e.closeAndFund(0);
    await g.e.send(g.other, release(g.e, g.other, g.a, g.u, 0));
    expect(g.e.call(g.a).capacityReleased).toBe(true);
  });

  it("a holding in use can't be closed, and a $WIG price drop gives new calls nothing without breaking release", async () => {
    const { e, u, a } = await twoCalls();
    await e.fails("HoldingInUse", e.keeper, e.ix.closeHolding(e.keeper.publicKey, u.publicKey));
    await e.send(e.keeper, e.ix.setWigPrice(e.keeper.publicKey, 100_000_000n));
    const c = await e.place(u, { stake: sol(0.1), risk: 100, multiplierBps: 20_000 });
    expect(eligible(e, c)).toBe(0n);
    await e.settle(a, { refund: {} });
    expect(e.capacity(u)).toBe(sol(0.3));
  });
});
