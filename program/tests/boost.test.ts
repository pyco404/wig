import { Keypair, SystemProgram, type PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { pda } from "@wig/client";
import { DAY, Env, HOUR, sol } from "./env";

const M = 1_000_000; // 1M WIG is worth 1 SOL in these tests

const deposit = (e: Env, amount: bigint) =>
  e.send(e.admin, SystemProgram.transfer({
    fromPubkey: e.admin.publicKey, toPubkey: pda.boostVault(), lamports: amount,
  }));

/** Up wins. `winner` risks 1 SOL holding `wig`; `loser` risks 3 SOL holding plenty. Both claimed. */
async function settled(wig: number, e?: Env, id = 0) {
  e ??= await Env.create();
  const [winner, loser] = [e.wallet(), e.wallet()];
  const winnerWig = e.setWig(winner.publicKey, wig);
  const loserWig = e.setWig(loser.publicKey, 100 * M);
  const round = await e.createRound(HOUR, id);
  await e.call(winner, round, "up", sol(2), 50, winnerWig);
  await e.call(loser, round, "down", sol(3), 100, loserWig);
  await e.lock(round, 100n);
  await e.settle(round, 101n);
  await e.claim(winner, round);
  await e.claim(loser, round);
  return { e, winner, loser, winnerWig, loserWig, round };
}

const claimIx = (e: Env, u: Keypair, round: PublicKey, epoch: number, wig: PublicKey | null) =>
  e.ix.claimBoost(u.publicKey, round, epoch, wig);

describe("boost", () => {
  it("pays eligible / epoch total at-risk, counting winners and losers", async () => {
    const { e, winner, winnerWig, round } = await settled(5 * M);
    await deposit(e, sol(8));
    expect(e.epoch(0).totalAtRisk.toString()).toBe(sol(4).toString());
    await e.closeAndFund(0);
    // 1 / 4 of 8 SOL
    expect(await e.claimBoost(winner, round, 0, winnerWig)).toBe(sol(2));
  });

  it("caps at the $WIG held when it's worth less than the at-risk", async () => {
    const { e, winner, winnerWig, round } = await settled(0.25 * M);
    expect(e.position(round, winner).eligibleAtRisk.toString()).toBe(sol(0.25).toString());
    await deposit(e, sol(8));
    await e.closeAndFund(0);
    expect(await e.claimBoost(winner, round, 0, winnerWig)).toBe(sol(0.5));
  });

  it("uses the lower of the call-time and claim-time balance", async () => {
    const sold = await settled(1 * M);
    await deposit(sold.e, sol(8));
    await sold.e.closeAndFund(0);
    sold.e.setWig(sold.winner.publicKey, 0.5 * M);
    expect(await sold.e.claimBoost(sold.winner, sold.round, 0, sold.winnerWig)).toBe(sol(1));

    const bought = await settled(0.5 * M);
    await deposit(bought.e, sol(8));
    await bought.e.closeAndFund(0);
    bought.e.setWig(bought.winner.publicKey, 50 * M);
    expect(await bought.e.claimBoost(bought.winner, bought.round, 0, bought.winnerWig)).toBe(sol(1));
  });

  it("gives nothing without $WIG, and a failed claim can be retried after topping up", async () => {
    const { e, winner, winnerWig, round } = await settled(1 * M);
    await deposit(e, sol(8));
    await e.closeAndFund(0);
    await e.fails("NoBoost", winner, claimIx(e, winner, round, 0, null));
    e.setWig(winner.publicKey, 0);
    await e.fails("NoBoost", winner, claimIx(e, winner, round, 0, winnerWig));
    e.setWig(winner.publicKey, 1 * M);
    expect(await e.claimBoost(winner, round, 0, winnerWig)).toBe(sol(2));
  });

  it("rejects losers, double claims, borrowed or fake $WIG accounts and wrong epochs", async () => {
    const { e, winner, loser, winnerWig, loserWig, round } = await settled(5 * M);
    await deposit(e, sol(8));
    await e.fails("WrongEpochState", winner, claimIx(e, winner, round, 0, winnerWig));
    await e.closeAndFund(0);
    await e.fails("NoBoost", loser, claimIx(e, loser, round, 0, loserWig));
    await e.fails("InvalidWigAccount", winner, claimIx(e, winner, round, 0, loserWig));
    const fake = e.setWig(winner.publicKey, 100 * M, Keypair.generate().publicKey);
    await e.fails("InvalidWigAccount", winner, claimIx(e, winner, round, 0, fake));
    await e.fails("NoBoost", winner, claimIx(e, winner, round, 1, winnerWig));
    await e.claimBoost(winner, round, 0, winnerWig);
    await e.fails("AlreadyClaimed", winner, claimIx(e, winner, round, 0, winnerWig));
  });

  it("rolls the unallocated share into the next epoch and never overspends", async () => {
    const first = await settled(1 * M);
    const { e } = first;
    await deposit(e, sol(8));
    await e.closeAndFund(0);
    expect(e.epoch(0).reserved.toString()).toBe(sol(2).toString());
    // Epoch 1 gets the 6 SOL that epoch 0 could never pay out, while 2 SOL stay promised.
    const second = await settled(1 * M, e, 1);
    await e.closeAndFund(1);
    expect(e.epoch(1).pot.toString()).toBe(sol(6).toString());
    expect(await e.claimBoost(second.winner, second.round, 1, second.winnerWig)).toBe(sol(1.5));
    expect(await e.claimBoost(first.winner, first.round, 0, first.winnerWig)).toBe(sol(2));
    expect(e.boostVault().reserved.toNumber()).toBe(0);
    expect(e.spare(pda.boostVault())).toBe(sol(4.5));
  });

  it("expires unclaimed boost after 7 days, back into the pot", async () => {
    const { e, winner, winnerWig, round } = await settled(1 * M);
    await deposit(e, sol(8));
    await e.closeAndFund(0);
    e.advance(7 * DAY);
    await e.fails("TooEarly", winner, e.ix.expireEpoch(winner.publicKey, 0));
    e.advance(1);
    await e.fails("BoostExpired", winner, claimIx(e, winner, round, 0, winnerWig));
    await e.send(winner, e.ix.expireEpoch(winner.publicKey, 0));
    await e.fails("WrongEpochState", winner, e.ix.expireEpoch(winner.publicKey, 0));
    expect(e.boostVault().reserved.toNumber()).toBe(0);
    await e.closeAndFund(1);
    expect(e.epoch(1).pot.toString()).toBe(sol(8).toString());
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
