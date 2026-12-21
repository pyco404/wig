import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Keypair, SystemProgram, type PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { pda } from "@wig/client";
import { DAY, Env, HOUR, sol, wig } from "./env";

const M = 1_000_000; // 1M WIG is worth 1 SOL in these tests

/** Lifts the limit on boost per win out of the way of tests about something else. */
const unlimited = (e: Env) => e.send(e.admin, e.ix.updateConfig(e.admin.publicKey, { maxBoostRatioBps: 65_535 }));

/** Up wins, past the cap. `winner` holds `held` $WIG and wins the 3 SOL `loser` risked, who holds plenty. Both claimed. */
async function settled(held: number, e?: Env, id = 0, limited = false) {
  e ??= await Env.create();
  if (!limited) await unlimited(e);
  const [winner, loser] = [e.wallet(), e.wallet()];
  if (held) await e.hold(winner, held);
  await e.hold(loser, 100 * M);
  const round = await e.createRound(HOUR, id);
  await e.call(winner, round, "up", sol(2), 50);
  await e.call(loser, round, "down", sol(3), 100);
  await e.lock(round, 100n);
  await e.settle(round, 150n);
  await e.claim(winner, round);
  await e.claim(loser, round);
  return { e, winner, loser, round };
}

const claimIx = (e: Env, u: Keypair, round: PublicKey, epoch: number) => e.ix.claimBoost(u.publicKey, round, epoch, e.wigMint, TOKEN_PROGRAM_ID);

describe("boost", () => {
  it("shares the pot by SOL won, among winners who hold $WIG", async () => {
    const { e, winner, round } = await settled(5 * M);
    await e.depositBoost(4 * M);
    expect(e.position(round, winner)).toMatchObject({ multiplierPct: 200, wigHeld: expect.anything(), win: expect.anything() });
    // The gross win, before the 1% fee.
    expect(e.position(round, winner).win.toString()).toBe(sol(3).toString());
    expect(e.epoch(0).totalWin.toString()).toBe(sol(3).toString());
    expect(e.epoch(0).totalWeight.toString()).toBe(sol(6).toString());
    await e.closeAndFund(0);
    const account = e.setWig(winner.publicKey, 0);
    expect(await e.claimBoost(winner, round, 0)).toBe(wig(4 * M));
    // Paid from the pot to the wallet. It counts for nothing until the keeper posts a new 24h minimum.
    expect(e.wigBalance(pda.boostWig())).toBe(0n);
    expect(e.wigBalance(account)).toBe(wig(4 * M));
    expect(e.holding(winner).amount.toString()).toBe(wig(5 * M).toString());
  });

  it("follows what was won, not what was at risk", async () => {
    const e = await Env.create();
    await unlimited(e);
    const [far, near, rival] = [e.wallet(), e.wallet(), e.wallet()];
    for (const u of [far, near]) await e.hold(u, 5 * M);
    const rounds: PublicKey[] = [];
    // The same calls, but one price goes to the cap of +100% and the other halfway there in logs.
    for (const [u, end] of [[far, 2_000_000n], [near, 1_414_214n]] as const) {
      const round = await e.createRound(4 * HOUR, 0, Keypair.generate().publicKey);
      await e.call(u, round, "up", sol(1), 100);
      await e.call(rival, round, "down", sol(1), 100);
      await e.lock(round, 1_000_000n);
      await e.settle(round, end);
      await e.claim(u, round);
      rounds.push(round);
    }
    await e.depositBoost(3 * M);
    await e.closeAndFund(0);
    expect(Number(e.epoch(0).totalWin) / 1e9).toBeCloseTo(1.5, 5);
    expect(Number(await e.claimBoost(far, rounds[0], 0)) / 1e12).toBeCloseTo(2, 5);
    expect(Number(await e.claimBoost(near, rounds[1], 0)) / 1e12).toBeCloseTo(1, 5);
  });

  it("multiplies by share of all $WIG: 1.25x from 0.01%, 1.5x from 0.1%, 2x from 0.5% and never more", async () => {
    const e = await Env.create();
    await unlimited(e);
    // Of 1B $WIG. Everyone wins 0.05 SOL; the last one holds nothing.
    const held = [0.06 * M, 0.1 * M, 1 * M, 5 * M, 200 * M, 0];
    const users = held.map(() => e.wallet());
    const round = await e.createRound();
    for (const [i, u] of users.entries()) {
      if (held[i]) await e.hold(u, held[i]);
      await e.call(u, round, "up", sol(1), 100);
    }
    await e.call(e.wallet(), round, "down", sol(0.3), 100);
    await e.lock(round, 100n);
    await e.settle(round, 150n);
    expect(users.map((u) => e.position(round, u).multiplierPct)).toEqual([100, 125, 150, 200, 200, 100]);
    expect(e.epoch(0).totalWin.toString()).toBe(sol(0.3).toString());
    // 0.05 x (1 + 1.25 + 1.5 + 2 + 2)
    expect(e.epoch(0).totalWeight.toString()).toBe(sol(0.3875).toString());
    await e.depositBoost(0.0775 * M);
    await e.closeAndFund(0);
    for (const [i, share] of [1, 1.25, 1.5, 2, 2].entries()) {
      await e.claim(users[i], round);
      expect(await e.claimBoost(users[i], round, 0)).toBe(wig(share * 0.01 * M));
    }
    await e.claim(users[5], round);
    await e.hold(users[5], 5 * M);
    await e.fails("NoBoost", users[5], claimIx(e, users[5], round, 0));
    expect(e.boostVault().reserved.toNumber()).toBe(0);
  });

  it("counts a win only up to the value of the $WIG held", async () => {
    const { e, winner, round } = await settled(0.3 * M);
    await e.depositBoost(4 * M);
    await e.closeAndFund(0);
    // 0.3 of the 3 SOL won, at the same 1.25x
    expect(await e.claimBoost(winner, round, 0)).toBe(wig(0.4 * M));
  });

  it("ignores $WIG in the wallet until the keeper has posted 24h of it", async () => {
    const e = await Env.create();
    const u = e.wallet();
    e.setWig(u.publicKey, 100 * M);
    const round = await e.createRound();
    await e.call(u, round, "up", sol(1), 100);
    expect(e.position(round, u).wigHeld.toNumber()).toBe(0);
    expect(e.round(round).upWeight.toNumber()).toBe(0);
  });

  it("needs the real $WIG mint along with a holding", async () => {
    const e = await Env.create();
    const u = e.wallet();
    await e.hold(u, 1 * M);
    const round = await e.createRound();
    const ix = async (mint: PublicKey) => {
      const i = await e.ix.placeCall(u.publicKey, round, "up", sol(1), 100, e.wigMint);
      i.keys.find((k) => k.pubkey.equals(e.wigMint))!.pubkey = mint;
      return i;
    };
    await e.fails("MissingMint", u, ix(e.program.programId));
    await e.fails("ConstraintAddress", u, ix(e.fakeMint()));
  });

  it("uses the lower of the call-time and claim-time holding, for value and multiplier", async () => {
    const less = await settled(3 * M);
    await less.e.hold(less.winner, 0.3 * M);
    await less.e.depositBoost(4.8 * M);
    await less.e.closeAndFund(0);
    // 0.3 x 1.25 out of 3 x 1.5
    expect(await less.e.claimBoost(less.winner, less.round, 0)).toBe(wig(0.4 * M));

    const more = await settled(0.3 * M);
    await more.e.hold(more.winner, 50 * M);
    await more.e.depositBoost(4 * M);
    await more.e.closeAndFund(0);
    expect(await more.e.claimBoost(more.winner, more.round, 0)).toBe(wig(0.4 * M));
  });

  it("gives nothing after selling, and a failed claim can be retried after holding again", async () => {
    const { e, winner, round } = await settled(3 * M);
    await e.depositBoost(4 * M);
    await e.hold(winner, 0);
    await e.closeAndFund(0);
    await e.fails("NoBoost", winner, claimIx(e, winner, round, 0));
    await e.hold(winner, 3 * M);
    expect(await e.claimBoost(winner, round, 0)).toBe(wig(4 * M));
  });

  it("refunded rounds count for nothing", async () => {
    const e = await Env.create();
    const [a, b] = [e.wallet(), e.wallet()];
    for (const u of [a, b]) await e.hold(u, 5 * M);
    const round = await e.createRound();
    await e.call(a, round, "up", sol(1), 100);
    await e.call(b, round, "down", sol(1), 100);
    await e.lock(round, 100n);
    await e.settle(round, 100n);
    await e.claim(a, round);
    await e.depositBoost(4 * M);
    await e.closeAndFund(0);
    expect(e.epoch(0)).toMatchObject({ funded: true });
    expect([e.epoch(0).totalWin, e.epoch(0).totalWeight, e.epoch(0).reserved].map(Number)).toEqual([0, 0, 0]);
    await e.fails("NoBoost", a, claimIx(e, a, round, 0));
  });

  it("only the admin can change the tiers, up to 2x, and never in favour of calls already placed", async () => {
    const { e, winner, round } = await settled(0.3 * M);
    const tiers = (...t: [number, number][]) => t.map(([minBps, multiplierPct]) => ({ minBps, multiplierPct }));
    const set = (who: Keypair, t: ReturnType<typeof tiers>) => e.ix.updateConfig(who.publicKey, { boostTiers: t });
    expect(e.config().boostTiers).toEqual(tiers([1, 125], [10, 150], [50, 200]));
    await e.fails("Unauthorized", e.keeper, set(e.keeper, tiers([1, 125], [10, 150], [50, 200])));
    for (const bad of [tiers([1, 125], [10, 150], [50, 201]), tiers([0, 125], [10, 150], [50, 200]), tiers([1, 99], [10, 150], [50, 200]),
      tiers([10, 125], [10, 150], [50, 200]), tiers([1, 160], [10, 150], [50, 200]), tiers([1, 125], [10, 150], [10_001, 200])]) {
      await e.fails("InvalidTiers", e.admin, set(e.admin, bad));
    }
    await e.send(e.admin, set(e.admin, tiers([1, 200], [2, 200], [3, 200])));
    await e.depositBoost(4 * M);
    await e.closeAndFund(0);
    expect(await e.claimBoost(winner, round, 0)).toBe(wig(0.4 * M));
  });

  it("rejects losers, double claims, other people's holdings and wrong epochs", async () => {
    const { e, winner, loser, round } = await settled(5 * M);
    await e.depositBoost(8 * M);
    await e.fails("WrongEpochState", winner, claimIx(e, winner, round, 0));
    await e.closeAndFund(0);
    await e.fails("NoBoost", loser, claimIx(e, loser, round, 0));
    await e.fails("NoBoost", winner, claimIx(e, winner, round, 1));
    const borrowed = await claimIx(e, winner, round, 0);
    borrowed.keys.find((k) => k.pubkey.equals(pda.holding(winner.publicKey)))!.pubkey = pda.holding(loser.publicKey);
    await expect(e.send(winner, borrowed)).rejects.toThrow("ConstraintSeeds");
    await e.claimBoost(winner, round, 0);
    await e.fails("AlreadyClaimed", winner, claimIx(e, winner, round, 0));
  });

  it("limits each wallet to 5 SOL worth per epoch across all its positions", async () => {
    const e = await Env.create();
    await unlimited(e);
    const [winner, loser] = [e.wallet(), e.wallet()];
    await e.hold(winner, 100 * M);
    const rounds: PublicKey[] = [];
    for (const duration of [HOUR, 4 * HOUR]) {
      const round = await e.createRound(duration);
      await e.call(winner, round, "up", sol(3), 100);
      await e.call(loser, round, "down", sol(2), 100);
      rounds.push(round);
    }
    for (const round of rounds) {
      await e.lock(round, 100n);
      await e.settle(round, 200n);
      await e.claim(winner, round);
    }
    // Each position won 2 SOL, half of all, so its share is 4M $WIG.
    await e.depositBoost(8 * M);
    await e.closeAndFund(0);
    expect(await e.claimBoost(winner, rounds[0], 0)).toBe(wig(4 * M));
    expect(await e.claimBoost(winner, rounds[1], 0)).toBe(wig(1 * M));
    // What the cap held back can't be claimed by anyone, so it's free for the next pot.
    expect(e.boostVault().reserved.toNumber()).toBe(0);
    await e.closeAndFund(1);
    expect(e.epoch(1).pot.toString()).toBe(wig(3 * M).toString());
  });

  it("on a quiet day, a single winner gets half their win and the rest joins the next pot", async () => {
    const { e, winner, round } = await settled(5 * M, undefined, 0, true);
    expect(e.config().maxBoostRatioBps).toBe(5000);
    // 50 SOL worth, all of it the only winner's share.
    await e.depositBoost(50 * M);
    await e.closeAndFund(0);
    expect(e.boostVault().reserved.toString()).toBe(wig(50 * M).toString());
    // Won 3 SOL.
    expect(await e.claimBoost(winner, round, 0)).toBe(wig(1.5 * M));
    expect(e.boostVault().reserved.toNumber()).toBe(0);
    expect(e.wigBalance(pda.boostWig())).toBe(wig(48.5 * M));
    await e.closeAndFund(1);
    expect(e.epoch(1).pot.toString()).toBe(wig(48.5 * M).toString());
    // The first epoch has nothing left to return.
    e.advance(7 * DAY + 1);
    await e.send(winner, e.ix.expireEpoch(winner.publicKey, 0));
    expect(e.epoch(1).pot.toString()).toBe(wig(48.5 * M).toString());
    expect(e.wigBalance(pda.boostWig())).toBe(wig(48.5 * M));
  });

  it("limits each win by its own size, at the $WIG price when claimed, and leaves smaller shares alone", async () => {
    const e = await Env.create();
    const [big, small, rival] = [e.wallet(), e.wallet(), e.wallet()];
    // Both hold enough for 2x and to count their whole win: 1.5 and 0.5 SOL.
    for (const u of [big, small]) await e.hold(u, 5 * M);
    const round = await e.createRound();
    await e.call(big, round, "up", sol(3), 100);
    await e.call(small, round, "up", sol(1), 100);
    await e.call(rival, round, "down", sol(2), 100);
    await e.lock(round, 100n);
    await e.settle(round, 150n);
    for (const u of [big, small]) await e.claim(u, round);
    // Shares: 0.6 and 0.2 SOL worth. Neither win is boosted by more than half.
    await e.depositBoost(0.8 * M);
    await e.closeAndFund(0);
    expect(await e.claimBoost(big, round, 0)).toBe(wig(0.6 * M));
    // $WIG is now worth 4 times as much: 0.2M is 0.8 SOL, over half of the 0.5 SOL won.
    await e.send(e.keeper, e.ix.setWigPrice(e.keeper.publicKey, 4_000_000_000n));
    expect(await e.claimBoost(small, round, 0)).toBe(wig(0.0625 * M));
    expect(e.boostVault().reserved.toNumber()).toBe(0);
  });

  it("only the admin can change the limit per win, and never to zero", async () => {
    const { e, winner, round } = await settled(5 * M, undefined, 0, true);
    const set = (who: Keypair, maxBoostRatioBps: number) => e.ix.updateConfig(who.publicKey, { maxBoostRatioBps });
    await e.fails("Unauthorized", e.keeper, set(e.keeper, 6000));
    await e.fails("InvalidBoostRatio", e.admin, set(e.admin, 0));
    await e.send(e.admin, set(e.admin, 1000));
    await e.depositBoost(50 * M);
    await e.closeAndFund(0);
    expect(await e.claimBoost(winner, round, 0)).toBe(wig(0.3 * M));
  });

  it("lets the admin change the cap, and starts afresh each epoch", async () => {
    const first = await settled(3 * M);
    const { e } = first;
    await e.send(e.admin, e.ix.updateConfig(e.admin.publicKey, { maxBoostPerEpoch: sol(0.5) }));
    await e.depositBoost(8 * M);
    await e.closeAndFund(0);
    expect(await e.claimBoost(first.winner, first.round, 0)).toBe(wig(0.5 * M));
    const next = await e.createRound(HOUR, 1);
    await e.call(first.winner, next, "up", sol(1), 100);
    await e.call(first.loser, next, "down", sol(1), 100);
    await e.lock(next, 100n);
    await e.settle(next, 150n);
    await e.claim(first.winner, next);
    await e.depositBoost(8 * M);
    await e.closeAndFund(1);
    expect(await e.claimBoost(first.winner, next, 1)).toBe(wig(0.5 * M));
  });

  it("rolls the whole pot over at once when no winner holds $WIG", async () => {
    const { e } = await settled(0);
    await e.depositBoost(4 * M);
    await e.closeAndFund(0);
    expect(e.epoch(0).totalWin.toString()).toBe(sol(3).toString());
    expect([e.epoch(0).totalWeight, e.epoch(0).reserved].map(Number)).toEqual([0, 0]);
    const next = await settled(3 * M, e, 1);
    await e.closeAndFund(1);
    expect(await e.claimBoost(next.winner, next.round, 1)).toBe(wig(4 * M));
  });

  it("never promises the same $WIG twice, and returns what wasn't claimed after 7 days", async () => {
    const { e, winner, round } = await settled(0.3 * M);
    await e.depositBoost(4 * M);
    await e.closeAndFund(0);
    await e.closeAndFund(1);
    expect(e.epoch(1).pot.toNumber()).toBe(0);
    e.setTime(e.epoch(0).claimDeadline.toNumber());
    await e.fails("TooEarly", winner, e.ix.expireEpoch(winner.publicKey, 0));
    expect(await e.claimBoost(winner, round, 0)).toBe(wig(0.4 * M));
    e.advance(1);
    await e.send(winner, e.ix.expireEpoch(winner.publicKey, 0));
    await e.fails("WrongEpochState", winner, e.ix.expireEpoch(winner.publicKey, 0));
    expect(e.boostVault().reserved.toNumber()).toBe(0);
    await e.closeAndFund(2);
    expect(e.epoch(2).pot.toString()).toBe(wig(3.6 * M).toString());
  });

  it("can't be claimed after 7 days", async () => {
    const { e, winner, round } = await settled(3 * M);
    await e.depositBoost(4 * M);
    await e.closeAndFund(0);
    e.advance(7 * DAY + 1);
    await e.fails("BoostExpired", winner, claimIx(e, winner, round, 0));
  });

  it("counts a round in the epoch it settles in, not the one it was called in", async () => {
    const e = await Env.create();
    const [a, b] = [e.wallet(), e.wallet()];
    const round = await e.createRound(DAY);
    await e.call(a, round, "up", sol(1), 100);
    await e.call(b, round, "down", sol(1), 100);
    await e.lock(round, 100n);
    await e.closeAndFund(0);
    await e.settle(round, 150n);
    expect(e.epoch(0).totalWin.toNumber()).toBe(0);
    expect(Number(e.epoch(1).totalWin)).toBeGreaterThan(0);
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
    await e.depositBoost(4 * M);
    await e.closeAndFund(0);
    // $WIG triples: the 4M share is now worth 12 SOL, so only 5 SOL worth is paid.
    await e.send(e.keeper, e.ix.setWigPrice(e.keeper.publicKey, 3_000_000_000n));
    expect(await e.claimBoost(winner, round, 0)).toBe((wig(4 * M) * 5n) / 12n);
  });

  it("pays only into the winner's own $WIG account", async () => {
    const { e, winner, loser, round } = await settled(5 * M);
    await e.depositBoost(8 * M);
    await e.closeAndFund(0);
    const ix = await claimIx(e, winner, round, 0);
    ix.keys.find((k) => k.pubkey.equals(e.wig(winner)))!.pubkey = e.wig(loser);
    await expect(e.send(winner, ix)).rejects.toThrow("ConstraintTokenOwner");
  });

  it("SOL sent to the vault never counts as pot; only the admin and the distribution wallet can sweep it", async () => {
    const { e, winner } = await settled(1 * M);
    await e.send(e.admin, SystemProgram.transfer({ fromPubkey: e.admin.publicKey, toPubkey: pda.boostVault(), lamports: sol(2) }));
    await e.closeAndFund(0);
    expect(e.epoch(0).pot.toNumber()).toBe(0);
    const wallet = Keypair.generate().publicKey;
    await e.fails("Unauthorized", winner, e.ix.sweepBoostSol(winner.publicKey, winner.publicKey));
    await e.send(e.admin, e.ix.sweepBoostSol(e.admin.publicKey, wallet));
    // Plus the 1% of 3 SOL won.
    expect(e.balance(wallet)).toBe(sol(2.03));
    const distributor = e.wallet();
    await e.fails("Unauthorized", distributor, e.ix.sweepBoostSol(distributor.publicKey, distributor.publicKey));
    await e.fails("Unauthorized", distributor, e.ix.updateConfig(distributor.publicKey, { distributor: distributor.publicKey }));
    await e.send(e.admin, e.ix.updateConfig(e.admin.publicKey, { distributor: distributor.publicKey }));
    await e.send(e.admin, SystemProgram.transfer({ fromPubkey: e.admin.publicKey, toPubkey: pda.boostVault(), lamports: sol(1) }));
    await e.send(distributor, e.ix.sweepBoostSol(distributor.publicKey, wallet));
    expect(e.balance(wallet)).toBe(sol(3.03));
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

  it("upgrades a config from before caps and tiers existed, for the admin only", async () => {
    const e = await Env.create();
    const now = e.config();
    e.ageConfig();
    await e.fails("AccountDidNotDeserialize", e.keeper, e.ix.setWigPrice(e.keeper.publicKey, 1n));
    await e.fails("Unauthorized", e.keeper, e.ix.upgradeConfig(e.keeper.publicKey));
    await e.send(e.admin, e.ix.upgradeConfig(e.admin.publicKey));
    expect(JSON.stringify(e.config())).toBe(JSON.stringify(now));
    expect(e.spare(pda.config())).toBe(0n);
    // Running it again leaves the admin's own settings alone.
    await e.send(e.admin, e.ix.updateConfig(e.admin.publicKey, { maxMoveBps: Array(10).fill(700) }));
    await e.send(e.admin, e.ix.upgradeConfig(e.admin.publicKey));
    expect(e.config().maxMoveBps).toEqual(Array(10).fill(700));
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
