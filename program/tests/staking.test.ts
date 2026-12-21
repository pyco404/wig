import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import type { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { pda } from "@wig/client";
import { DAY, Env, HOUR, sol, wig } from "./env";

const M = 1_000_000; // 1M WIG is worth 1 SOL in these tests
const eligible = (e: Env, r: PublicKey, u: Keypair) => BigInt(e.position(r, u).eligibleAtRisk.toString());

describe("staking", () => {
  it("moves $WIG into the vault, and stakes add up", async () => {
    const e = await Env.create();
    const u = e.wallet();
    await e.stake(u, 100);
    await e.stake(u, 50);
    expect(e.userStake(u).amount.toString()).toBe(wig(150).toString());
    expect(e.wigBalance(pda.stakeVault())).toBe(wig(150));
  });

  it("can't stake nothing or more than the wallet holds", async () => {
    const e = await Env.create();
    const u = e.wallet();
    await expect(e.stake(u, 0)).rejects.toThrow("NotEnoughStaked");
    await e.stake(u, 10);
    await expect(e.send(u, e.ix.stakeWig(u.publicKey, e.wigMint, TOKEN_PROGRAM_ID, 1n)))
      .rejects.toThrow("insufficient funds");
  });

  it("unstakes after a 7 day cooldown, once", async () => {
    const e = await Env.create();
    const u = e.wallet();
    await e.stake(u, 100);
    const account = e.setWig(u.publicKey, 0);
    await expect(e.withdraw(u)).rejects.toThrow("NothingToWithdraw");
    await expect(e.unstake(u, 101)).rejects.toThrow("NotEnoughStaked");
    await expect(e.unstake(u, 0)).rejects.toThrow("NotEnoughStaked");
    await e.unstake(u, 60);
    e.advance(7 * DAY - 1);
    await expect(e.withdraw(u)).rejects.toThrow("CooldownActive");
    e.advance(1);
    await e.withdraw(u);
    expect(e.wigBalance(account)).toBe(wig(60));
    expect(e.wigBalance(pda.stakeVault())).toBe(wig(40));
    await expect(e.withdraw(u)).rejects.toThrow("NothingToWithdraw");
  });

  it("a second request restarts the cooldown for everything pending", async () => {
    const e = await Env.create();
    const u = e.wallet();
    await e.stake(u, 100);
    await e.unstake(u, 40);
    e.advance(5 * DAY);
    await e.unstake(u, 10);
    e.advance(5 * DAY);
    await expect(e.withdraw(u)).rejects.toThrow("CooldownActive");
    e.advance(2 * DAY);
    const account = e.setWig(u.publicKey, 0);
    await e.withdraw(u);
    expect(e.wigBalance(account)).toBe(wig(50));
  });

  it("nobody can unstake or withdraw for someone else", async () => {
    const e = await Env.create();
    const [u, thief] = [e.wallet(), e.wallet()];
    await e.stake(u, 100);
    await e.stake(thief, 1);
    await e.unstake(u, 100);
    e.advance(7 * DAY);
    for (const ix of [
      await e.ix.requestUnstake(thief.publicKey, 1n),
      await e.ix.withdrawWig(thief.publicKey, e.wigMint, TOKEN_PROGRAM_ID),
    ]) {
      ix.keys.find((k) => k.pubkey.equals(pda.stake(thief.publicKey)))!.pubkey = pda.stake(u.publicKey);
      await expect(e.send(thief, ix)).rejects.toThrow("ConstraintSeeds");
    }
  });
});

describe("boost capacity", () => {
  /** A user with 1 SOL of staked $WIG in two open rounds, risking 0.7 SOL in each. */
  async function twoRounds() {
    const e = await Env.create();
    const [u, rival] = [e.wallet(), e.wallet()];
    await e.stake(u, 1 * M);
    const [a, b] = [await e.createRound(HOUR), await e.createRound(4 * HOUR)];
    await e.call(u, a, "up", sol(0.7), 100);
    await e.call(u, b, "up", sol(0.7), 100);
    return { e, u, rival, a, b };
  }

  it("open positions together can't use more than the staked value", async () => {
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
    await e.fails("MissingStake", u, e.ix.claim(u.publicKey, a, false));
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

  it("blocks unstaking $WIG that open calls rely on", async () => {
    const e = await Env.create();
    const u = e.wallet();
    await e.stake(u, 1 * M);
    const round = await e.createRound();
    await e.call(u, round, "up", sol(0.6), 100);
    await expect(e.unstake(u, 0.5 * M)).rejects.toThrow("CapacityInUse");
    await e.unstake(u, 0.4 * M);
    e.setTime(e.round(round).lockTs.toNumber());
    await e.cancel(round);
    await e.claim(u, round);
    await e.unstake(u, 0.6 * M);
  });

  it("$WIG in cooldown gives no capacity", async () => {
    const e = await Env.create();
    const u = e.wallet();
    await e.stake(u, 1 * M);
    await e.unstake(u, 0.8 * M);
    const round = await e.createRound();
    await e.call(u, round, "up", sol(1), 100);
    expect(eligible(e, round, u)).toBe(sol(0.2));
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
