import { Keypair, SystemProgram } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { pda, winFee } from "@wig/client";
import { DAY, Env, HOUR, sol } from "./env";

/** a: Up 1 SOL @50%, b: Up 2 SOL @25%, c: Down 1 SOL @100%, d: Down 4 SOL @5% */
async function mixedRound() {
  const e = await Env.create();
  const [a, b, c, d] = [e.wallet(), e.wallet(), e.wallet(), e.wallet()];
  const round = await e.createRound();
  await e.call(a, round, "up", sol(1), 50);
  await e.call(b, round, "up", sol(2), 25);
  await e.call(c, round, "down", sol(1), 100);
  await e.call(d, round, "down", sol(4), 5);
  return { e, round, a, b, c, d };
}

describe("round schedule", () => {
  it.each([
    [HOUR, 15 * 60], [4 * HOUR, HOUR], [DAY, 6 * HOUR], [7 * DAY, 42 * HOUR], [30 * DAY, 7.5 * DAY],
  ])("duration %i stays open for max(15 min, 25%%) = %i", async (duration, open) => {
    const e = await Env.create();
    const r = e.round(await e.createRound(duration));
    expect(r.lockTs.toNumber() - r.openTs.toNumber()).toBe(open);
    expect(r.endTs.toNumber() - r.lockTs.toNumber()).toBe(duration);
  });

  it("rejects other durations and non-keepers", async () => {
    const e = await Env.create();
    await e.fails("InvalidDuration", e.keeper, e.ix.createRound(e.keeper.publicKey, e.mint, 2 * HOUR, 0));
    await e.fails("InvalidDuration", e.keeper, e.ix.createRound(e.keeper.publicKey, e.mint, 60, 0));
    const x = e.wallet();
    await e.fails("Unauthorized", x, e.ix.createRound(x.publicKey, e.mint, HOUR, 0));
  });

  it("allows one open round per token and expiry, and the next once it locks", async () => {
    const e = await Env.create();
    const [a, b] = [e.wallet(), e.wallet()];
    const first = await e.createRound(HOUR, 0);
    await e.createRound(4 * HOUR, 0);
    await e.fails("RoundAlreadyOpen", e.keeper, e.ix.createRound(e.keeper.publicKey, e.mint, HOUR, 1));
    await e.call(a, first, "up", sol(1), 100);
    await e.call(b, first, "down", sol(1), 100);
    await e.lock(first);
    const second = await e.createRound(HOUR, 1);
    expect(e.round(first).status).toEqual({ locked: {} });
    expect(e.round(second).status).toEqual({ open: {} });
  });
});

describe("rounds opened by a caller", () => {
  it("the first caller pays the rent and gets it back on close; the keeper pays for the market", async () => {
    const e = await Env.create();
    const u = e.wallet();
    const round = pda.round(e.mint, HOUR, 0);
    const [userBefore, keeperBefore] = [e.balance(u.publicKey), e.balance(e.keeper.publicKey)];
    await e.sendAs([u, e.keeper],
      e.ix.createRound(e.keeper.publicKey, e.mint, HOUR, 0, u.publicKey),
      e.ix.placeCall(u.publicKey, round, "up", sol(1), 25, false));
    const fees = 10_000n;
    const position = e.balance(pda.position(round, u.publicKey));
    const rent = e.balance(round) + e.balance(pda.vault(round)) - sol(1);
    expect(userBefore - e.balance(u.publicKey)).toBe(sol(1) + rent + position + fees);
    expect(keeperBefore - e.balance(e.keeper.publicKey)).toBe(e.balance(pda.market(e.mint, HOUR)));
    expect(e.round(round).rentPayer.equals(u.publicKey)).toBe(true);

    e.setTime(e.round(round).lockTs.toNumber());
    await e.cancel(round);
    expect(await e.claim(u, round)).toBe(sol(1));
    const before = e.balance(u.publicKey);
    await e.send(e.keeper, e.ix.closeRound(e.keeper.publicKey, round, u.publicKey));
    expect(e.balance(u.publicKey) - before).toBe(rent);
  });

  it("needs the keeper's approval", async () => {
    const e = await Env.create();
    const u = e.wallet();
    await e.fails("Unauthorized", u, e.ix.createRound(u.publicKey, e.mint, HOUR, 0, u.publicKey));
    const ix = await e.ix.createRound(e.keeper.publicKey, e.mint, HOUR, 0, u.publicKey);
    ix.keys.find((k) => k.pubkey.equals(e.keeper.publicKey))!.isSigner = false;
    await expect(e.send(u, ix)).rejects.toThrow("AccountNotSigner");
  });
});

describe("rolling rounds", () => {
  it("locks one round and opens the next in a single transaction", async () => {
    const { e, round } = await mixedRound();
    const k = e.keeper.publicKey;
    e.setTime(e.round(round).lockTs.toNumber());
    await e.send(e.keeper, e.ix.lockRound(k, e.ref(round), 100n), e.ix.createRound(k, e.mint, HOUR, 1));
    const next = e.round(pda.round(e.mint, HOUR, 1));
    expect(e.round(round).status).toEqual({ locked: {} });
    expect(next.status).toEqual({ open: {} });
    expect(next.openTs.toNumber()).toBe(e.round(round).lockTs.toNumber());
  });

  it("runs several live rounds at once, each with its own calls, prices and payouts", async () => {
    const e = await Env.create();
    const [a, b] = [e.wallet(), e.wallet()];
    const rounds = [await e.createRound(HOUR, 0)];
    // A 1h round opens every 15 minutes, so four are live when the first one ends.
    for (let i = 0; i < 4; i++) {
      await e.call(a, rounds[i], "up", sol(i + 1), 100);
      await e.call(b, rounds[i], "down", sol(1), 100);
      await e.lock(rounds[i], BigInt(100 + i * 10));
      rounds.push(await e.createRound(HOUR, i + 1));
    }
    expect(rounds.map((r) => Object.keys(e.round(r).status)[0])).toEqual(["locked", "locked", "locked", "locked", "open"]);
    // Every round ends at 115: above the starts of the first two (100, 110), below the others (120, 130).
    for (let i = 0; i < 4; i++) await e.settle(rounds[i], 115n);
    expect(rounds.map((r) => Object.keys(e.round(r).status)[0])).toEqual(["upWon", "upWon", "downWon", "downWon", "open"]);
    expect(await e.claim(a, rounds[1])).toBe(sol(2.99));
    expect(await e.claim(b, rounds[1])).toBe(0n);
    expect(await e.claim(a, rounds[2])).toBe(0n);
    expect(await e.claim(b, rounds[2])).toBe(sol(3.97));
    expect(await e.claim(a, rounds[0])).toBe(sol(1.99));
    expect(await e.claim(b, rounds[3])).toBe(sol(4.96));
  });
});

describe("placing calls", () => {
  it("records at-risk and moves the full stake to the vault", async () => {
    const { e, round, a } = await mixedRound();
    const r = e.round(round);
    expect(r.upAtRisk.toString()).toBe(sol(1).toString());
    expect(r.downAtRisk.toString()).toBe(sol(1.2).toString());
    expect(r.upStake.toString()).toBe(sol(3).toString());
    expect(e.spare(pda.vault(round))).toBe(sol(8));
    expect(e.position(round, a).atRisk.toString()).toBe(sol(0.5).toString());
  });

  it("enforces risk 5-100 in steps of 5 and a stake that puts something at risk", async () => {
    const e = await Env.create();
    const u = e.wallet();
    const round = await e.createRound();
    for (const risk of [0, 4, 7, 101, 105, 255]) {
      await e.fails("InvalidRisk", u, e.ix.placeCall(u.publicKey, round, "up", sol(1), risk, false));
    }
    await e.fails("StakeTooSmall", u, e.ix.placeCall(u.publicKey, round, "up", 19n, 5, false));
    await e.fails("StakeTooSmall", u, e.ix.placeCall(u.publicKey, round, "up", 0n, 100, false));
  });

  it("allows one position per wallet, on either side", async () => {
    const e = await Env.create();
    const u = e.wallet();
    const round = await e.createRound();
    await e.call(u, round, "up", sol(1), 50);
    await e.fails("already in use", u, e.ix.placeCall(u.publicKey, round, "up", sol(1), 50, false));
    await e.fails("already in use", u, e.ix.placeCall(u.publicKey, round, "down", sol(1), 50, false));
  });

  it("rejects calls from lock time on, even before the keeper locks", async () => {
    const { e, round } = await mixedRound();
    const late = e.wallet();
    const place = () => e.ix.placeCall(late.publicKey, round, "up", sol(1), 50, false);
    e.setTime(e.round(round).lockTs.toNumber());
    await e.fails("CallsClosed", late, place());
    await e.lock(round);
    await e.fails("CallsClosed", late, place());
    e.setTime(e.round(round).lockTs.toNumber() - 1);
    await e.fails("CallsClosed", late, place());
  });
});

describe("settlement", () => {
  it("Up wins with mixed risk: winners split the losing at-risk pro rata", async () => {
    const { e, round, a, b, c, d } = await mixedRound();
    await e.lock(round, 100n);
    await e.settle(round, 101n);
    expect(e.round(round).status).toEqual({ upWon: {} });
    // Losing pool 1.2 SOL; a and b each have 0.5 of the 1.0 SOL at risk, so win 0.6 less 1%.
    const boostBefore = e.spare(pda.boostVault());
    expect(await e.claim(a, round)).toBe(sol(1.594));
    expect(e.spare(pda.boostVault()) - boostBefore).toBe(sol(0.006));
    expect(await e.claim(b, round)).toBe(sol(2.594));
    expect(await e.claim(c, round)).toBe(0n);
    expect(await e.claim(d, round)).toBe(sol(3.8));
    expect(e.spare(pda.boostVault()) - boostBefore).toBe(sol(0.012));
    expect(e.spare(pda.vault(round))).toBe(0n);
    expect(e.round(round).owed.toNumber()).toBe(0);
  });

  it("Down wins with mixed risk", async () => {
    const { e, round, a, b, c, d } = await mixedRound();
    await e.lock(round, 100n);
    await e.settle(round, 99n);
    // Losing pool 1.0 SOL split 1.0 : 0.2
    const [cWin, dWin] = [(sol(1) * sol(1)) / sol(1.2), (sol(0.2) * sol(1)) / sol(1.2)];
    expect(await e.claim(d, round)).toBe(sol(4) + dWin - winFee(dWin, 100));
    expect(await e.claim(a, round)).toBe(sol(0.5));
    expect(await e.claim(b, round)).toBe(sol(1.5));
    const vaultBefore = e.spare(pda.boostVault());
    expect(await e.claim(c, round)).toBe(sol(1) + cWin - winFee(cWin, 100));
    // 1 lamport of rounding goes to the boost vault with the last winner's fee.
    expect(sol(1) - cWin - dWin).toBe(1n);
    expect(e.spare(pda.boostVault()) - vaultBefore).toBe(winFee(cWin, 100) + 1n);
    expect(e.spare(pda.vault(round))).toBe(0n);
  });

  it("flat price refunds everyone and counts nothing toward boost", async () => {
    const { e, round, a, b, c, d } = await mixedRound();
    await e.lock(round, 100n);
    await e.settle(round, 100n);
    expect(e.round(round).status).toEqual({ flat: {} });
    expect(await e.claim(a, round)).toBe(sol(1));
    expect(await e.claim(b, round)).toBe(sol(2));
    expect(await e.claim(c, round)).toBe(sol(1));
    expect(await e.claim(d, round)).toBe(sol(4));
    expect(e.epoch(0).totalAtRisk.toNumber()).toBe(0);
    expect(e.spare(pda.boostVault())).toBe(0n);
  });

  it("only the keeper can lock or settle, on time, with a real price", async () => {
    const { e, round, a } = await mixedRound();
    await e.fails("TooEarly", e.keeper, e.ix.lockRound(e.keeper.publicKey, e.ref(round), 1n));
    e.setTime(e.round(round).lockTs.toNumber());
    await e.fails("Unauthorized", a, e.ix.lockRound(a.publicKey, e.ref(round), 1n));
    await e.fails("InvalidPrice", e.keeper, e.ix.lockRound(e.keeper.publicKey, e.ref(round), 0n));
    await e.lock(round, 100n);
    await e.fails("TooEarly", e.keeper, e.ix.settleRound(e.keeper.publicKey, round, 0, 1n));
    await e.fails("WrongStatus", a, e.ix.claim(a.publicKey, round, false));
    e.setTime(e.round(round).endTs.toNumber());
    await e.fails("Unauthorized", a, e.ix.settleRound(a.publicKey, round, 0, 1n));
    await e.settle(round, 101n);
    await e.fails("WrongStatus", e.keeper, e.ix.settleRound(e.keeper.publicKey, round, 0, 99n));
  });
});

describe("claims", () => {
  it("cannot be claimed twice", async () => {
    const { e, round, a, c } = await mixedRound();
    await e.lock(round, 100n);
    await e.settle(round, 101n);
    await e.claim(a, round);
    await e.fails("AlreadyClaimed", a, e.ix.claim(a.publicKey, round, false));
    await e.claim(c, round);
    await e.fails("AlreadyClaimed", c, e.ix.claim(c.publicKey, round, false));
  });

  it("cannot claim someone else's position", async () => {
    const { e, round, a, b } = await mixedRound();
    await e.lock(round, 100n);
    await e.settle(round, 101n);
    const ix = await e.program.methods.claim().accountsStrict({
      user: b.publicKey, round, vault: pda.vault(round), position: pda.position(round, a.publicKey),
      boostVault: pda.boostVault(), holding: null,
    }).instruction();
    await expect(e.send(b, ix)).rejects.toThrow("Unauthorized");
  });

  it("stays solvent for awkward amounts, with every leftover lamport in the boost vault", async () => {
    const e = await Env.create();
    const round = await e.createRound();
    const ups = [[333_333_333n, 5], [1_000_000_007n, 35], [77_777_777n, 100], [12_345_679n, 65]] as const;
    const downs = [[999_999_937n, 95], [500_000_003n, 15], [31n, 100]] as const;
    const users: Keypair[] = [];
    for (const [side, list] of [["up", ups], ["down", downs]] as const) {
      for (const [stake, risk] of list) {
        const u = e.wallet();
        await e.call(u, round, side, stake, risk);
        users.push(u);
      }
    }
    const total = [...ups, ...downs].reduce((s, [stake]) => s + stake, 0n);
    await e.lock(round, 5n);
    await e.settle(round, 6n);
    const boostBefore = e.spare(pda.boostVault());
    let paid = 0n;
    for (const u of users) paid += await e.claim(u, round);
    expect(paid + e.spare(pda.boostVault()) - boostBefore).toBe(total);
    expect(e.spare(pda.vault(round))).toBe(0n);
  });
});

describe("win fee", () => {
  const setFee = (e: Env, winFeeBps: number) => e.ix.updateConfig(e.admin.publicKey, { winFeeBps });

  it("defaults to 1%; only the admin can change it, up to 3%", async () => {
    const e = await Env.create();
    expect(e.config().winFeeBps).toBe(100);
    await e.fails("Unauthorized", e.keeper, e.ix.updateConfig(e.keeper.publicKey, { winFeeBps: 0 }));
    await e.fails("FeeTooHigh", e.admin, setFee(e, 301));
    await e.fails("FeeTooHigh", e.admin, setFee(e, 65_535));
    await e.send(e.admin, setFee(e, 300));
    expect(e.config().winFeeBps).toBe(300);
    // Other settings leave it alone.
    await e.send(e.admin, e.ix.updateConfig(e.admin.publicKey, { maxRisk: 50 }));
    expect(e.config().winFeeBps).toBe(300);
  });

  it("keeps the fee a round opened with, whatever the admin does later", async () => {
    const { e, round, a, b } = await mixedRound();
    await e.send(e.admin, setFee(e, 300));
    await e.lock(round, 100n);
    const next = await e.createRound(HOUR, 1);
    await e.settle(round, 101n);
    await e.send(e.admin, setFee(e, 0));
    expect(await e.claim(a, round)).toBe(sol(1.594));
    expect(await e.claim(b, round)).toBe(sol(2.594));
    expect([e.round(round).winFeeBps, e.round(next).winFeeBps]).toEqual([100, 300]);
  });

  it.each([0, 1, 100, 300])("at %i bps: rounds down for the winner, and the vault pays out to the last lamport", async (bps) => {
    const e = await Env.create();
    await e.send(e.admin, setFee(e, bps));
    const round = await e.createRound();
    const ups = [[333_333_333n, 5], [1_000_000_007n, 35], [77_777_777n, 100], [20n, 5]] as const;
    const winners = ups.map(() => e.wallet());
    for (const [i, [stake, risk]] of ups.entries()) await e.call(winners[i], round, "up", stake, risk);
    const loser = e.wallet();
    await e.call(loser, round, "down", 999_999_937n, 95);
    await e.lock(round, 5n);
    await e.settle(round, 6n);
    const [pool, side] = [(999_999_937n * 95n) / 100n, ups.reduce((s, [stake, risk]) => s + (stake * BigInt(risk)) / 100n, 0n)];
    let [fees, gross] = [0n, 0n];
    const before = e.spare(pda.boostVault());
    for (const [i, [stake, risk]] of ups.entries()) {
      const win = (((stake * BigInt(risk)) / 100n) * pool) / side;
      const fee = (win * BigInt(bps)) / 10_000n;
      [fees, gross] = [fees + fee, gross + win];
      expect(await e.claim(winners[i], round)).toBe(stake + win - fee);
      const dust = i === ups.length - 1 ? pool - gross : 0n;
      expect(e.spare(pda.boostVault()) - before).toBe(fees + dust);
    }
    // The loser pays no fee: they keep exactly what they didn't risk.
    expect(await e.claim(loser, round)).toBe(999_999_937n - pool);
    expect(e.spare(pda.vault(round))).toBe(0n);
    expect(e.round(round).owed.toNumber()).toBe(0);
  });

  it("takes nothing from a cancelled round", async () => {
    const e = await Env.create();
    const [round, u] = [await e.createRound(), e.wallet()];
    await e.call(u, round, "up", sol(3), 100);
    e.setTime(e.round(round).lockTs.toNumber());
    await e.cancel(round);
    expect(await e.claim(u, round)).toBe(sol(3));
    expect(e.spare(pda.boostVault())).toBe(0n);
  });
});

describe("cancelling", () => {
  it("one-sided round: lock is refused, cancel refunds in full, next round can open", async () => {
    const e = await Env.create();
    const [a, b] = [e.wallet(), e.wallet()];
    const round = await e.createRound();
    await e.call(a, round, "up", sol(1), 50);
    await e.call(b, round, "up", sol(3), 100);
    await e.fails("NotCancellable", e.keeper, e.ix.cancelRound(e.keeper.publicKey, e.ref(round)));
    e.setTime(e.round(round).lockTs.toNumber());
    await e.fails("OneSided", e.keeper, e.ix.lockRound(e.keeper.publicKey, e.ref(round), 1n));
    await e.cancel(round, a); // anyone can
    expect(await e.claim(a, round)).toBe(sol(1));
    expect(await e.claim(b, round)).toBe(sol(3));
    await e.createRound(HOUR, 1);
  });

  // max(1h, duration) after the missed lock or settle
  it.each([[HOUR, HOUR], [4 * HOUR, 4 * HOUR], [DAY, DAY], [30 * DAY, 30 * DAY]])(
    "duration %i: anyone can refund a round never locked, %i seconds late, and no sooner", async (duration, delay) => {
      const e = await Env.create();
      const [a, b] = [e.wallet(), e.wallet()];
      const round = await e.createRound(duration);
      await e.call(a, round, "up", sol(1), 50);
      await e.call(b, round, "down", sol(2), 25);
      e.setTime(e.round(round).lockTs.toNumber() + delay - 1);
      await e.fails("NotCancellable", a, e.ix.cancelRound(a.publicKey, e.ref(round)));
      e.advance(1);
      await e.fails("TooLate", e.keeper, e.ix.lockRound(e.keeper.publicKey, e.ref(round), 1n));
      await e.cancel(round, a);
      expect(await e.claim(a, round)).toBe(sol(1));
      expect(await e.claim(b, round)).toBe(sol(2));
      await e.createRound(duration, 1);
    });

  it.each([[HOUR, HOUR], [7 * DAY, 7 * DAY]])(
    "duration %i: anyone can refund a round never settled, %i seconds late, and no sooner", async (duration, delay) => {
      const e = await Env.create();
      const [a, b] = [e.wallet(), e.wallet()];
      const round = await e.createRound(duration);
      await e.call(a, round, "up", sol(1), 50);
      await e.call(b, round, "down", sol(2), 25);
      await e.lock(round);
      e.setTime(e.round(round).endTs.toNumber() + delay - 1);
      await e.fails("NotCancellable", a, e.ix.cancelRound(a.publicKey, e.ref(round)));
      e.advance(1);
      await e.cancel(round, a);
      expect(await e.claim(b, round)).toBe(sol(2));
      await e.fails("WrongStatus", e.keeper, e.ix.settleRound(e.keeper.publicKey, round, 0, 1n));
    });

  it("cancelling an old locked round leaves the newer open round alone", async () => {
    const { e, round } = await mixedRound();
    await e.lock(round);
    await e.createRound(HOUR, 1);
    e.setTime(e.round(round).endTs.toNumber() + DAY);
    await e.cancel(round);
    await e.fails("RoundAlreadyOpen", e.keeper, e.ix.createRound(e.keeper.publicKey, e.mint, HOUR, 2));
  });
});

describe("closing accounts", () => {
  it("round closes only when nobody is owed; an unclaimed 100% loss doesn't block it", async () => {
    const { e, round, a, b, c, d } = await mixedRound();
    const close = () => e.ix.closeRound(e.keeper.publicKey, round, e.keeper.publicKey);
    await e.fails("WrongStatus", e.keeper, close());
    await e.lock(round, 100n);
    await e.settle(round, 101n);
    await e.claim(a, round);
    await e.claim(b, round);
    await e.fails("PayoutsOutstanding", e.keeper, close());
    await e.claim(d, round);
    await e.send(e.keeper, close());
    expect(e.exists(round)).toBe(false);
    expect(e.exists(pda.vault(round))).toBe(false);
    // c lost everything and never claimed, but can still get the position rent back.
    await e.send(c, e.ix.closePosition(c.publicKey, round));
    expect(e.exists(pda.position(round, c.publicKey))).toBe(false);
  });

  it("position can't be closed while a payout is waiting", async () => {
    const { e, round, a } = await mixedRound();
    await e.fails("ClaimPayoutFirst", a, e.ix.closePosition(a.publicKey, round));
    await e.lock(round, 100n);
    await e.settle(round, 101n);
    await e.fails("ClaimPayoutFirst", a, e.ix.closePosition(a.publicKey, round));
    await e.claim(a, round);
    await e.send(a, e.ix.closePosition(a.publicKey, round));
    await e.fails("AccountNotInitialized", a, e.ix.claim(a.publicKey, round, false));
  });

  it("lamports sent straight to a round vault don't change payouts", async () => {
    const { e, round, a } = await mixedRound();
    await e.send(a, Promise.resolve(SystemProgram.transfer({
      fromPubkey: a.publicKey, toPubkey: pda.vault(round), lamports: sol(1),
    })));
    await e.lock(round, 100n);
    await e.settle(round, 101n);
    expect(await e.claim(a, round)).toBe(sol(1.594));
  });
});
