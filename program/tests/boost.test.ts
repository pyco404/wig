import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Keypair, SystemProgram, type PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { pda } from "@wig/client";
import { DAY, Env, HOUR, sol, wig } from "./env";

const M = 1_000_000; // 1M WIG is worth 1 SOL in these tests

/** Up wins. `winner` risks 1 SOL with `staked` $WIG; `loser` risks 3 SOL with plenty. Both claimed. */
async function settled(staked: number, e?: Env, id = 0) {
  e ??= await Env.create();
  const [winner, loser] = [e.wallet(), e.wallet()];
  if (staked) await e.stake(winner, staked);
  await e.stake(loser, 100 * M);
  const round = await e.createRound(HOUR, id);
  await e.call(winner, round, "up", sol(2), 50);
  await e.call(loser, round, "down", sol(3), 100);
  await e.lock(round, 100n);
  await e.settle(round, 101n);
  await e.claim(winner, round);
  await e.claim(loser, round);
  return { e, winner, loser, round };
}

const claimIx = (e: Env, u: Keypair, round: PublicKey, epoch: number) => e.ix.claimBoost(u.publicKey, round, epoch, e.wigMint, TOKEN_PROGRAM_ID);

describe("boost", () => {
  it("pays eligible / epoch total at-risk, counting winners and losers", async () => {
    const { e, winner, round } = await settled(5 * M);
    await e.depositBoost(8 * M);
    expect(e.epoch(0).totalAtRisk.toString()).toBe(sol(4).toString());
    await e.closeAndFund(0);
    // 1 / 4 of 8M $WIG
    const before = e.userStake(winner).amount;
    expect(await e.claimBoost(winner, round, 0)).toBe(wig(2 * M));
    // Paid from the pot straight into the stake, not the wallet.
    expect(e.wigBalance(pda.boostWig())).toBe(wig(6 * M));
    expect(e.userStake(winner).amount.sub(before).toString()).toBe(wig(2 * M).toString());
    expect(e.wigBalance(pda.stakeVault())).toBe(wig(107 * M));
  });

  it("caps at the staked $WIG when it's worth less than the at-risk", async () => {
    const { e, winner, round } = await settled(0.25 * M);
    expect(e.position(round, winner).eligibleAtRisk.toString()).toBe(sol(0.25).toString());
    await e.depositBoost(8 * M);
    await e.closeAndFund(0);
    expect(await e.claimBoost(winner, round, 0)).toBe(wig(0.5 * M));
  });

  it("ignores $WIG that is only held in the wallet", async () => {
    const e = await Env.create();
    const u = e.wallet();
    e.setWig(u.publicKey, 100 * M);
    const round = await e.createRound();
    await e.call(u, round, "up", sol(1), 100);
    expect(e.position(round, u).eligibleAtRisk.toNumber()).toBe(0);
  });

  it("uses the lower of the call-time and claim-time stake", async () => {
    const less = await settled(1 * M);
    await less.e.unstake(less.winner, 0.5 * M);
    await less.e.depositBoost(8 * M);
    await less.e.closeAndFund(0);
    expect(await less.e.claimBoost(less.winner, less.round, 0)).toBe(wig(1 * M));

    const more = await settled(0.5 * M);
    await more.e.stake(more.winner, 50 * M);
    await more.e.depositBoost(8 * M);
    await more.e.closeAndFund(0);
    expect(await more.e.claimBoost(more.winner, more.round, 0)).toBe(wig(1 * M));
  });

  it("gives nothing after unstaking, and a failed claim can be retried after staking again", async () => {
    const { e, winner, round } = await settled(1 * M);
    await e.depositBoost(8 * M);
    await e.unstake(winner, 1 * M);
    await e.closeAndFund(0);
    await e.fails("NoBoost", winner, claimIx(e, winner, round, 0));
    await e.stake(winner, 1 * M);
    expect(await e.claimBoost(winner, round, 0)).toBe(wig(2 * M));
  });

  it("rejects losers, double claims, other people's stakes and wrong epochs", async () => {
    const { e, winner, loser, round } = await settled(5 * M);
    await e.depositBoost(8 * M);
    await e.fails("WrongEpochState", winner, claimIx(e, winner, round, 0));
    await e.closeAndFund(0);
    await e.fails("NoBoost", loser, claimIx(e, loser, round, 0));
    await e.fails("NoBoost", winner, claimIx(e, winner, round, 1));
    const borrowed = await claimIx(e, winner, round, 0);
    borrowed.keys.find((k) => k.pubkey.equals(pda.stake(winner.publicKey)))!.pubkey = pda.stake(loser.publicKey);
    await expect(e.send(winner, borrowed)).rejects.toThrow("ConstraintSeeds");
    await e.claimBoost(winner, round, 0);
    await e.fails("AlreadyClaimed", winner, claimIx(e, winner, round, 0));
  });

  it("limits each wallet to 5 SOL worth per epoch across all its positions", async () => {
    const e = await Env.create();
    const [winner, loser] = [e.wallet(), e.wallet()];
    await e.stake(winner, 100 * M);
    const rounds: PublicKey[] = [];
    for (const duration of [HOUR, 4 * HOUR]) {
      const round = await e.createRound(duration);
      await e.call(winner, round, "up", sol(3), 100);
      await e.call(loser, round, "down", sol(2), 100);
      rounds.push(round);
    }
    for (const round of rounds) {
      await e.lock(round, 100n);
      await e.settle(round, 101n);
      await e.claim(winner, round);
    }
    // Each position's share is 3 / 10 of 13M $WIG = 3.9M
    await e.depositBoost(13 * M);
    await e.closeAndFund(0);
    expect(await e.claimBoost(winner, rounds[0], 0)).toBe(wig(3.9 * M));
    expect(await e.claimBoost(winner, rounds[1], 0)).toBe(wig(1.1 * M));
    // What the cap held back is still set aside, and returns to the pot when the epoch expires.
    expect(e.boostVault().reserved.toString()).toBe(wig(2.8 * M).toString());
    e.advance(7 * DAY + 1);
    await e.send(winner, e.ix.expireEpoch(winner.publicKey, 0));
    expect(e.boostVault().reserved.toNumber()).toBe(0);
  });

  it("lets the admin change the cap, and starts afresh each epoch", async () => {
    const first = await settled(1 * M);
    const { e } = first;
    await e.send(e.admin, e.ix.updateConfig(e.admin.publicKey, { maxBoostPerEpoch: sol(0.5) }));
    await e.depositBoost(8 * M);
    await e.closeAndFund(0);
    expect(await e.claimBoost(first.winner, first.round, 0)).toBe(wig(0.5 * M));
    const next = await e.createRound(HOUR, 1);
    await e.call(first.winner, next, "up", sol(1), 100);
    await e.call(first.loser, next, "down", sol(1), 100);
    await e.lock(next, 100n);
    await e.settle(next, 101n);
    await e.claim(first.winner, next);
    await e.closeAndFund(1);
    expect(await e.claimBoost(first.winner, next, 1)).toBe(wig(0.5 * M));
  });

  it("rolls the unallocated share into the next epoch and never overspends", async () => {
    const first = await settled(1 * M);
    const { e } = first;
    await e.depositBoost(8 * M);
    await e.closeAndFund(0);
    expect(e.epoch(0).reserved.toString()).toBe(wig(2 * M).toString());
    // Epoch 1 gets the 6M that epoch 0 could never pay out, while 2M stay promised.
    const second = await settled(1 * M, e, 1);
    await e.closeAndFund(1);
    expect(e.epoch(1).pot.toString()).toBe(wig(6 * M).toString());
    expect(await e.claimBoost(second.winner, second.round, 1)).toBe(wig(1.5 * M));
    expect(await e.claimBoost(first.winner, first.round, 0)).toBe(wig(2 * M));
    expect(e.boostVault().reserved.toNumber()).toBe(0);
    expect(e.wigBalance(pda.boostWig())).toBe(wig(4.5 * M));
  });

  it("expires unclaimed boost after 7 days, back into the pot", async () => {
    const { e, winner, round } = await settled(1 * M);
    await e.depositBoost(8 * M);
    await e.closeAndFund(0);
    e.advance(7 * DAY);
    await e.fails("TooEarly", winner, e.ix.expireEpoch(winner.publicKey, 0));
    e.advance(1);
    await e.fails("BoostExpired", winner, claimIx(e, winner, round, 0));
    await e.send(winner, e.ix.expireEpoch(winner.publicKey, 0));
    await e.fails("WrongEpochState", winner, e.ix.expireEpoch(winner.publicKey, 0));
    expect(e.boostVault().reserved.toNumber()).toBe(0);
    await e.closeAndFund(1);
    expect(e.epoch(1).pot.toString()).toBe(wig(8 * M).toString());
  });

  it("counts a round in the epoch it settles in, not the one it was called in", async () => {
    const e = await Env.create();
    const [a, b] = [e.wallet(), e.wallet()];
    const round = await e.createRound(DAY);
    await e.call(a, round, "up", sol(1), 100);
    await e.call(b, round, "down", sol(1), 100);
    await e.lock(round, 100n);
    await e.closeAndFund(0);
    await e.settle(round, 101n);
    expect(e.epoch(0).totalAtRisk.toNumber()).toBe(0);
    expect(e.epoch(1).totalAtRisk.toString()).toBe(sol(2).toString());
    expect(e.round(round).boostEpoch!.toNumber()).toBe(1);
  });

  it("epochs close after 24h, keeper only, and are funded once", async () => {
    const e = await Env.create();
    const x = e.wallet();
    await e.fails("TooEarly", e.keeper, e.ix.closeEpoch(e.keeper.publicKey, 0));
    await e.fails("WrongEpochState", e.keeper, e.ix.fundEpoch(e.keeper.publicKey, 0));
    e.advance(DAY + 100);
    await e.fails("Unauthorized", x, e.ix.closeEpoch(x.publicKey, 0));
    await e.closeAndFund(0);
    expect(e.epoch(1).startTs.toNumber()).toBe(e.epoch(0).endTs.toNumber());
    await e.fails("WrongEpochState", e.keeper, e.ix.fundEpoch(e.keeper.publicKey, 0));
  });

  it("measures the cap by value at the current $WIG price", async () => {
    const { e, winner, round } = await settled(5 * M);
    await e.depositBoost(8 * M);
    await e.closeAndFund(0);
    // $WIG triples: a 2M share is now worth 6 SOL, so only 5 SOL worth is paid.
    await e.send(e.keeper, e.ix.setWigPrice(e.keeper.publicKey, 3_000_000_000n));
    expect(await e.claimBoost(winner, round, 0)).toBe((wig(2 * M) * 5n) / 6n);
  });

  it("auto-staked boost adds capacity and has the normal 7 day cooldown", async () => {
    const { e, winner, round } = await settled(1 * M);
    await e.depositBoost(8 * M);
    await e.closeAndFund(0);
    await e.claimBoost(winner, round, 0);
    const next = await e.createRound(HOUR, 1);
    await e.call(winner, next, "up", sol(3), 100);
    expect(e.position(next, winner).eligibleAtRisk.toString()).toBe(sol(3).toString());
    e.setTime(e.round(next).lockTs.toNumber());
    await e.cancel(next);
    await e.claim(winner, next);
    const account = e.setWig(winner.publicKey, 0);
    await e.unstake(winner, 3 * M);
    await expect(e.withdraw(winner)).rejects.toThrow("CooldownActive");
    e.advance(7 * DAY);
    await e.withdraw(winner);
    expect(e.wigBalance(account)).toBe(wig(3 * M));
  });

  it("SOL sent to the vault never counts as pot; only the admin can sweep it", async () => {
    const { e, winner } = await settled(1 * M);
    await e.send(e.admin, SystemProgram.transfer({ fromPubkey: e.admin.publicKey, toPubkey: pda.boostVault(), lamports: sol(2) }));
    await e.closeAndFund(0);
    expect(e.epoch(0).pot.toNumber()).toBe(0);
    const wallet = Keypair.generate().publicKey;
    await e.fails("Unauthorized", winner, e.ix.sweepBoostSol(winner.publicKey, winner.publicKey));
    await e.send(e.admin, e.ix.sweepBoostSol(e.admin.publicKey, wallet));
    expect(e.balance(wallet)).toBe(sol(2));
    await e.fails("NothingToSweep", e.admin, e.ix.sweepBoostSol(e.admin.publicKey, wallet));
  });
});

describe("config", () => {
  it("can only be initialized by the upgrade authority, once", async () => {
    const e = await Env.create({ init: false });
    const x = e.wallet();
    await e.fails("Unauthorized", x, e.ix.initConfig(x.publicKey, x.publicKey, e.wigMint));
    const init = () => e.ix.initConfig(e.admin.publicKey, e.keeper.publicKey, e.wigMint);
    await e.send(e.admin, init());
    await e.fails("already in use", e.admin, init());
  });

  it("only the admin can rotate keys; only the keeper can post the $WIG price", async () => {
    const e = await Env.create();
    const next = e.wallet();
    await e.fails("Unauthorized", e.keeper, e.ix.updateConfig(e.keeper.publicKey, { keeper: next.publicKey }));
    await e.fails("InvalidRiskLimits", e.admin, e.ix.updateConfig(e.admin.publicKey, { minRisk: 7 }));
    await e.send(e.admin, e.ix.updateConfig(e.admin.publicKey, { keeper: next.publicKey }));
    await e.fails("Unauthorized", e.keeper, e.ix.setWigPrice(e.keeper.publicKey, 1n));
    await e.send(next, e.ix.setWigPrice(next.publicKey, 1n));
  });
});
