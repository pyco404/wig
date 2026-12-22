import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Keypair, SystemProgram, type PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { pda } from "@wig/client";
import { DAY, Env, HOUR, sol, wig } from "./env";

const M = 1_000_000; // 1M WIG is worth 1 SOL in these tests

/** Lifts the limit on boost per win out of the way of tests about something else. */
const unlimited = (e: Env) => e.send(e.admin, e.ix.updateConfig(e.admin.publicKey, { maxBoostRatioBps: 65_535 }));
/** A call that pays `payout` SOL if it hits: 100% at risk at 2x. */
const paying = (payout: number) => ({ stake: sol(payout / 2), risk: 100, multiplierBps: 20_000 });

/** `winner` holds `held` $WIG and hits a call that pays 3 SOL. A 1000 SOL vault, so the limits stay out of the way. */
async function won(held: number, e?: Env, limited = false) {
  e ??= await Env.create({ vault: 1_000 });
  if (!limited) await unlimited(e);
  const winner = e.wallet();
  if (held) await e.hold(winner, held);
  const call = await e.place(winner, paying(3));
  await e.hit(call);
  return { e, winner, call };
}

const claimIx = (e: Env, u: Keypair, call: PublicKey, epoch: number) => e.ix.claimBoost(u.publicKey, call, epoch, e.wigMint, TOKEN_PROGRAM_ID);

describe("boost", () => {
  it("shares the pot by what calls paid, among winners who hold $WIG", async () => {
    const { e, winner, call } = await won(5 * M);
    await e.depositBoost(4 * M);
    expect(e.call(call)).toMatchObject({ multiplierPct: 200, capacityReleased: false });
    expect(e.call(call).boostEpoch!.toNumber()).toBe(0);
    expect(e.epoch(0).totalWin.toString()).toBe(sol(3).toString());
    expect(e.epoch(0).totalWeight.toString()).toBe(sol(6).toString());
    await e.closeAndFund(0);
    const account = e.setWig(winner.publicKey, 0);
    expect(await e.claimBoost(winner, call, 0)).toBe(wig(4 * M));
    // Paid from the pot to the wallet. It counts for nothing until the keeper posts a new 24h minimum.
    expect(e.wigBalance(pda.boostWig())).toBe(0n);
    expect(e.wigBalance(account)).toBe(wig(4 * M));
    expect(e.holding(winner).amount.toString()).toBe(wig(5 * M).toString());
  });

  it("follows the payout, not the stake", async () => {
    const e = await Env.create({ vault: 1_000 });
    await unlimited(e);
    const [big, small] = [e.wallet(), e.wallet()];
    for (const u of [big, small]) await e.hold(u, 5 * M);
    // The same stake, at 4x and 2x.
    const a = await e.place(big, { stake: sol(0.5), risk: 100, multiplierBps: 40_000 });
    const b = await e.place(small, { stake: sol(0.5), risk: 100, multiplierBps: 20_000 });
    for (const c of [a, b]) await e.hit(c);
    await e.depositBoost(3 * M);
    await e.closeAndFund(0);
    expect(await e.claimBoost(big, a, 0)).toBe(wig(2 * M));
    expect(await e.claimBoost(small, b, 0)).toBe(wig(1 * M));
  });

  it("multiplies by share of all $WIG: 1.25x from 0.01%, 1.5x from 0.1%, 2x from 0.5% and never more", async () => {
    const e = await Env.create({ vault: 1_000 });
    await unlimited(e);
    // Of 1B $WIG. Every call pays 0.05 SOL; the last caller holds nothing.
    const held = [0.06 * M, 0.1 * M, 1 * M, 5 * M, 200 * M, 0];
    const users = held.map(() => e.wallet());
    const calls: PublicKey[] = [];
    for (const [i, u] of users.entries()) {
      if (held[i]) await e.hold(u, held[i]);
      calls.push(await e.place(u, paying(0.05)));
    }
    for (const c of calls) await e.hit(c);
    expect(calls.map((c) => e.call(c).multiplierPct)).toEqual([100, 125, 150, 200, 200, 100]);
    expect(e.epoch(0).totalWin.toString()).toBe(sol(0.3).toString());
    // 0.05 x (1 + 1.25 + 1.5 + 2 + 2)
    expect(e.epoch(0).totalWeight.toString()).toBe(sol(0.3875).toString());
    await e.depositBoost(0.0775 * M);
    await e.closeAndFund(0);
    for (const [i, share] of [1, 1.25, 1.5, 2, 2].entries()) expect(await e.claimBoost(users[i], calls[i], 0)).toBe(wig(share * 0.01 * M));
    await e.hold(users[5], 5 * M);
    await e.fails("NoBoost", users[5], claimIx(e, users[5], calls[5], 0));
    expect(e.boostVault().reserved.toNumber()).toBe(0);
  });

  it("counts a payout only up to the value of the $WIG held", async () => {
    const e = await Env.create({ vault: 1_000 });
    await unlimited(e);
    const { winner: capped, call: a } = await won(0.3 * M, e);
    const { winner: full, call: b } = await won(5 * M, e);
    // 0.3 of 3 SOL at 1.25x, and 3 SOL at 2x.
    expect(e.epoch(0).totalWeight.toString()).toBe(sol(6.375).toString());
    await e.depositBoost(0.6375 * M);
    await e.closeAndFund(0);
    expect(await e.claimBoost(capped, a, 0)).toBe(wig(0.0375 * M));
    expect(await e.claimBoost(full, b, 0)).toBe(wig(0.6 * M));
  });

  it("ignores $WIG in the wallet until the keeper has posted 24h of it", async () => {
    const e = await Env.create();
    const u = e.wallet();
    e.setWig(u.publicKey, 100 * M);
    const call = await e.place(u);
    expect(e.call(call).eligible.toNumber()).toBe(0);
    await e.hit(call);
    expect(e.epoch(0).totalWeight.toNumber()).toBe(0);
  });

  it("needs the real $WIG mint along with a holding", async () => {
    const e = await Env.create();
    const u = e.wallet();
    await e.hold(u, 1 * M);
    const ix = async (mint: PublicKey) => {
      const q = e.quote(u);
      const i = await e.ix.placeCall(q, e.wigMint);
      i.keys.find((k) => k.pubkey.equals(e.wigMint))!.pubkey = mint;
      return [e.signed(q), i] as const;
    };
    await e.fails("MissingMint", u, ...(await ix(e.program.programId)));
    await e.fails("ConstraintAddress", u, ...(await ix(e.fakeMint())));
  });

  it("uses the lower of the call-time and claim-time holding, for value and multiplier", async () => {
    const less = await won(3 * M);
    await less.e.hold(less.winner, 0.3 * M);
    await less.e.depositBoost(4.5 * M);
    await less.e.closeAndFund(0);
    // 0.3 x 1.25 out of 3 x 1.5
    expect(await less.e.claimBoost(less.winner, less.call, 0)).toBe(wig(0.375 * M));

    const more = await won(0.3 * M);
    await more.e.hold(more.winner, 50 * M);
    await more.e.depositBoost(4 * M);
    await more.e.closeAndFund(0);
    expect(await more.e.claimBoost(more.winner, more.call, 0)).toBe(wig(4 * M));
  });

  it("gives nothing after selling, and a failed claim can be retried after holding again", async () => {
    const { e, winner, call } = await won(3 * M);
    await e.depositBoost(4 * M);
    await e.hold(winner, 0);
    await e.closeAndFund(0);
    await e.fails("NoBoost", winner, claimIx(e, winner, call, 0));
    await e.hold(winner, 3 * M);
    expect(await e.claimBoost(winner, call, 0)).toBe(wig(4 * M));
  });

  it("misses, refunds and voided calls count for nothing", async () => {
    const e = await Env.create();
    const users = [e.wallet(), e.wallet(), e.wallet()];
    for (const u of users) await e.hold(u, 5 * M);
    const calls = await Promise.all(users.map((u) => e.place(u)));
    await e.settle(calls[1], { refund: {} });
    await e.settle(calls[2], { void: {} });
    await e.miss(calls[0]);
    await e.depositBoost(4 * M);
    await e.closeAndFund(0);
    expect([e.epoch(0).totalWin, e.epoch(0).totalWeight, e.epoch(0).reserved].map(Number)).toEqual([0, 0, 0]);
    for (const [i, u] of users.entries()) await e.fails("NoBoost", u, claimIx(e, u, calls[i], 0));
  });

  it("only the admin can change the tiers, up to 2x, and never in favour of calls already placed", async () => {
    const e = await Env.create({ vault: 1_000 });
    const tiers = (...t: [number, number][]) => t.map(([minBps, multiplierPct]) => ({ minBps, multiplierPct }));
    const set = (who: Keypair, t: ReturnType<typeof tiers>) => e.ix.updateConfig(who.publicKey, { boostTiers: t });
    expect(e.config().boostTiers).toEqual(tiers([1, 125], [10, 150], [50, 200]));
    await e.fails("Unauthorized", e.keeper, set(e.keeper, tiers([1, 125], [10, 150], [50, 200])));
    for (const bad of [tiers([1, 125], [10, 150], [50, 201]), tiers([0, 125], [10, 150], [50, 200]), tiers([1, 99], [10, 150], [50, 200]),
      tiers([10, 125], [10, 150], [50, 200]), tiers([1, 160], [10, 150], [50, 200]), tiers([1, 125], [10, 150], [10_001, 200])]) {
      await e.fails("InvalidTiers", e.admin, set(e.admin, bad));
    }
    const { winner, call } = await won(0.3 * M, e);
    await won(5 * M, e);
    await e.send(e.admin, set(e.admin, tiers([1, 200], [2, 200], [3, 200])));
    await e.depositBoost(0.6375 * M);
    await e.closeAndFund(0);
    expect(e.call(call).multiplierPct).toBe(125);
    // Still 0.3 x 1.25 of the 6.375 weighed when it hit, not 2x.
    expect(await e.claimBoost(winner, call, 0)).toBe(wig(0.0375 * M));
  });

  it("rejects calls that didn't hit, double claims, other people's holdings and wrong epochs", async () => {
    const { e, winner, call } = await won(5 * M);
    const loser = e.wallet();
    await e.hold(loser, 5 * M);
    const lost = await e.place(loser);
    await e.miss(lost);
    await e.depositBoost(8 * M);
    await e.fails("WrongEpochState", winner, claimIx(e, winner, call, 0));
    await e.closeAndFund(0);
    await e.fails("NoBoost", loser, claimIx(e, loser, lost, 0));
    await e.fails("NoBoost", winner, claimIx(e, winner, call, 1));
    await e.fails("Unauthorized", loser, claimIx(e, loser, call, 0));
    const borrowed = await claimIx(e, winner, call, 0);
    borrowed.keys.find((k) => k.pubkey.equals(pda.holding(winner.publicKey)))!.pubkey = pda.holding(loser.publicKey);
    await expect(e.send(winner, borrowed)).rejects.toThrow("ConstraintSeeds");
    await e.claimBoost(winner, call, 0);
    await e.fails("AlreadyClaimed", winner, claimIx(e, winner, call, 0));
  });

  it("limits each wallet to 5 SOL worth per epoch across all its calls", async () => {
    const e = await Env.create({ vault: 1_000 });
    await unlimited(e);
    const winner = e.wallet();
    await e.hold(winner, 100 * M);
    const calls = [await e.place(winner, paying(4)), await e.place(winner, paying(4))];
    for (const c of calls) await e.hit(c);
    // Each pays half of all, so its share is 4M $WIG.
    await e.depositBoost(8 * M);
    await e.closeAndFund(0);
    expect(await e.claimBoost(winner, calls[0], 0)).toBe(wig(4 * M));
    expect(await e.claimBoost(winner, calls[1], 0)).toBe(wig(1 * M));
    // What the cap held back can't be claimed by anyone, so it's free for the next pot.
    expect(e.boostVault().reserved.toNumber()).toBe(0);
    await e.closeAndFund(1);
    expect(e.epoch(1).pot.toString()).toBe(wig(3 * M).toString());
  });

  it("on a quiet day, a single winner gets half their payout and the rest joins the next pot", async () => {
    const { e, winner, call } = await won(5 * M, undefined, true);
    expect(e.config().maxBoostRatioBps).toBe(5000);
    // 50 SOL worth, all of it the only winner's share.
    await e.depositBoost(50 * M);
    await e.closeAndFund(0);
    expect(e.boostVault().reserved.toString()).toBe(wig(50 * M).toString());
    // Paid 3 SOL.
    expect(await e.claimBoost(winner, call, 0)).toBe(wig(1.5 * M));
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
    const e = await Env.create({ vault: 1_000 });
    const [big, small] = [e.wallet(), e.wallet()];
    for (const u of [big, small]) await e.hold(u, 5 * M);
    const a = await e.place(big, paying(1.5));
    const b = await e.place(small, paying(0.5));
    for (const c of [a, b]) await e.hit(c);
    // Shares: 0.6 and 0.2 SOL worth. Neither is more than half its payout.
    await e.depositBoost(0.8 * M);
    await e.closeAndFund(0);
    expect(await e.claimBoost(big, a, 0)).toBe(wig(0.6 * M));
    // $WIG is now worth 4 times as much: 0.2M is 0.8 SOL, over half of the 0.5 SOL paid.
    await e.send(e.keeper, e.ix.setWigPrice(e.keeper.publicKey, 4_000_000_000n));
    expect(await e.claimBoost(small, b, 0)).toBe(wig(0.0625 * M));
    expect(e.boostVault().reserved.toNumber()).toBe(0);
  });

  it("only the admin can change the limit per win, and never to zero", async () => {
    const { e, winner, call } = await won(5 * M, undefined, true);
    const set = (who: Keypair, maxBoostRatioBps: number) => e.ix.updateConfig(who.publicKey, { maxBoostRatioBps });
    await e.fails("Unauthorized", e.keeper, set(e.keeper, 6000));
    await e.fails("InvalidBoostRatio", e.admin, set(e.admin, 0));
    await e.send(e.admin, set(e.admin, 1000));
    await e.depositBoost(50 * M);
    await e.closeAndFund(0);
    expect(await e.claimBoost(winner, call, 0)).toBe(wig(0.3 * M));
  });

  it("lets the admin change the cap, and starts afresh each epoch", async () => {
    const { e, winner, call } = await won(3 * M);
    await e.send(e.admin, e.ix.updateConfig(e.admin.publicKey, { maxBoostPerEpoch: sol(0.5) }));
    await e.depositBoost(8 * M);
    await e.closeAndFund(0);
    expect(await e.claimBoost(winner, call, 0)).toBe(wig(0.5 * M));
    const next = await e.place(winner, paying(1));
    await e.hit(next);
    await e.depositBoost(8 * M);
    await e.closeAndFund(1);
    expect(await e.claimBoost(winner, next, 1)).toBe(wig(0.5 * M));
  });

  it("rolls the whole pot over at once when no winner holds $WIG", async () => {
    const { e } = await won(0);
    await e.depositBoost(4 * M);
    await e.closeAndFund(0);
    expect(e.epoch(0).totalWin.toString()).toBe(sol(3).toString());
    expect([e.epoch(0).totalWeight, e.epoch(0).reserved].map(Number)).toEqual([0, 0]);
    const next = await won(3 * M, e);
    await e.closeAndFund(1);
    expect(await e.claimBoost(next.winner, next.call, 1)).toBe(wig(4 * M));
  });

  it("never promises the same $WIG twice, and returns what wasn't claimed after 7 days", async () => {
    const e = await Env.create({ vault: 1_000 });
    await unlimited(e);
    const { winner, call } = await won(0.3 * M, e);
    const other = await won(3 * M, e);
    await e.depositBoost(4.875 * M);
    await e.closeAndFund(0);
    await e.closeAndFund(1);
    expect(e.epoch(1).pot.toNumber()).toBe(0);
    e.setTime(e.epoch(0).claimDeadline.toNumber());
    await e.fails("TooEarly", winner, e.ix.expireEpoch(winner.publicKey, 0));
    // 0.375 of 4.875
    expect(await e.claimBoost(winner, call, 0)).toBe(wig(0.375 * M));
    e.advance(1);
    await e.send(winner, e.ix.expireEpoch(winner.publicKey, 0));
    await e.fails("WrongEpochState", winner, e.ix.expireEpoch(winner.publicKey, 0));
    await e.fails("BoostExpired", other.winner, claimIx(e, other.winner, other.call, 0));
    expect(e.boostVault().reserved.toNumber()).toBe(0);
    await e.closeAndFund(2);
    expect(e.epoch(2).pot.toString()).toBe(wig(4.5 * M).toString());
  });

  it("counts a hit in the epoch it settles in, not the one it was called in", async () => {
    const e = await Env.create();
    const u = e.wallet();
    await e.hold(u, 5 * M);
    const call = await e.place(u, { duration: DAY });
    await e.closeAndFund(0);
    await e.settle(call, { hit: { hitTs: e.now() } });
    expect(e.epoch(0).totalWin.toNumber()).toBe(0);
    expect(Number(e.epoch(1).totalWin)).toBeGreaterThan(0);
    expect(e.call(call).boostEpoch!.toNumber()).toBe(1);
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
    const { e, winner, call } = await won(5 * M);
    await e.depositBoost(4 * M);
    await e.closeAndFund(0);
    // $WIG triples: the 4M share is now worth 12 SOL, so only 5 SOL worth is paid.
    await e.send(e.keeper, e.ix.setWigPrice(e.keeper.publicKey, 3_000_000_000n));
    expect(await e.claimBoost(winner, call, 0)).toBe((wig(4 * M) * 5n) / 12n);
  });

  it("pays only into the winner's own $WIG account", async () => {
    const { e, winner, call } = await won(5 * M);
    const other = e.wallet();
    e.setWig(other.publicKey, 1);
    await e.depositBoost(8 * M);
    await e.closeAndFund(0);
    const ix = await claimIx(e, winner, call, 0);
    ix.keys.find((k) => k.pubkey.equals(e.wig(winner)))!.pubkey = e.wig(other);
    await expect(e.send(winner, ix)).rejects.toThrow("ConstraintTokenOwner");
  });

  it("SOL in the boost vault never counts as pot; only the admin and the distribution wallet can sweep it", async () => {
    const { e, winner } = await won(1 * M);
    await e.send(e.admin, SystemProgram.transfer({ fromPubkey: e.admin.publicKey, toPubkey: pda.boostVault(), lamports: sol(2) }));
    await e.closeAndFund(0);
    expect(e.epoch(0).pot.toNumber()).toBe(0);
    const wallet = Keypair.generate().publicKey;
    await e.fails("Unauthorized", winner, e.ix.sweepBoostSol(winner.publicKey, winner.publicKey));
    await e.send(e.admin, e.ix.sweepBoostSol(e.admin.publicKey, wallet));
    expect(e.balance(wallet)).toBe(sol(2));
    const distributor = e.wallet();
    await e.fails("Unauthorized", distributor, e.ix.sweepBoostSol(distributor.publicKey, distributor.publicKey));
    await e.fails("Unauthorized", distributor, e.ix.updateConfig(distributor.publicKey, { distributor: distributor.publicKey }));
    await e.send(e.admin, e.ix.updateConfig(e.admin.publicKey, { distributor: distributor.publicKey }));
    await e.send(e.admin, SystemProgram.transfer({ fromPubkey: e.admin.publicKey, toPubkey: pda.boostVault(), lamports: sol(1) }));
    await e.send(distributor, e.ix.sweepBoostSol(distributor.publicKey, wallet));
    expect(e.balance(wallet)).toBe(sol(3));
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
