import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { encodeQuote, pda, PROGRAM_ID, QUOTE_DOMAIN, quoteInstruction } from "@wig/client";
import { DAY, Env, HOUR, sol } from "./env";

const n = (v: { toString(): string }) => BigInt(v.toString());
const MIN = 60;

describe("placing a call", () => {
  it("locks the quoted terms and moves the stake into the vault", async () => {
    const e = await Env.create();
    const user = e.wallet();
    const before = e.balance(user.publicKey);
    const call = await e.place(user, { side: "down", targetPrice: 800_000n, duration: 4 * HOUR, stake: sol(0.4), risk: 25, multiplierBps: 52_500, chanceBps: 1_700 });
    const c = e.call(call);
    expect(c).toMatchObject({ status: { open: {} }, side: { down: {} }, risk: 25, multiplierBps: 52_500, chanceBps: 1_700, capacityReleased: true });
    expect(n(c.atRisk)).toBe(sol(0.1));
    // At-risk × multiplier: 0.1 × 5.25
    expect(n(c.payout)).toBe(sol(0.525));
    expect(c.deadlineTs.toNumber()).toBe(e.now() + 4 * HOUR);
    expect(n(c.targetPrice)).toBe(800_000n);
    // The stake, plus rent for the call and the token's exposure record, plus the fee.
    expect(before - e.balance(user.publicKey)).toBeGreaterThan(sol(0.4));
    const h = e.house();
    expect(n(h.openStake)).toBe(sol(0.4));
    expect(n(h.openLiability)).toBe(sol(0.525));
    expect(n(e.exposure().openLiability)).toBe(sol(0.525));
    // The stakes held for callers aren't the vault's capital.
    expect(e.capital()).toBe(sol(100));
  });

  it("enforces risk 5-100 in steps of 5, a stake that puts something at risk, and the deadlines on offer", async () => {
    const e = await Env.create();
    const user = e.wallet();
    for (const risk of [0, 3, 105]) await expect(e.place(user, { risk })).rejects.toThrow("InvalidRisk");
    await expect(e.place(user, { stake: 10n, risk: 5 })).rejects.toThrow("StakeTooSmall");
    for (const duration of [0, 30 * MIN, 3 * HOUR, 7 * DAY]) await expect(e.place(user, { duration })).rejects.toThrow("InvalidDuration");
    for (const h of [1, 2, 4, 6, 12, 24]) await e.place(user, { duration: h * HOUR, stake: sol(0.05) });
  });

  it("needs a target above the price for Up and below it for Down", async () => {
    const e = await Env.create();
    const user = e.wallet();
    await expect(e.place(user, { side: "up", targetPrice: 1_000_000n })).rejects.toThrow("InvalidTarget");
    await expect(e.place(user, { side: "down", targetPrice: 1_200_000n })).rejects.toThrow("InvalidTarget");
    await expect(e.place(user, { entryPrice: 0n })).rejects.toThrow("InvalidPrice");
  });
});

describe("quotes", () => {
  it("expire after their time, and can't be issued for longer than a minute", async () => {
    const e = await Env.create();
    const user = e.wallet();
    const q = e.quote(user);
    e.advance(16);
    await e.fails("QuoteExpired", user, e.signed(q), e.ix.placeCall(q, null));
    const long = e.quote(user, { expiresTs: e.now() + 61 });
    await e.fails("QuoteExpired", user, e.signed(long), e.ix.placeCall(long, null));
  });

  it("can't be changed after the keeper signed them", async () => {
    const e = await Env.create();
    const user = e.wallet();
    const q = e.quote(user);
    const signed = e.signed(q);
    // Better odds than were signed: the Ed25519 program rejects the signature over the changed bytes.
    const better = { ...q, multiplierBps: 140_000 };
    const forged = quoteInstruction(e.keeper.publicKey, encodeQuote(better), signed.data.subarray(48, 112));
    await e.fails(/InstructionError \{ index: 0/, user, forged, e.ix.placeCall(better, null));
    // The signed quote sent with different terms in the call itself.
    await e.fails("BadQuote", user, e.signed(q), e.ix.placeCall({ ...q, nonce: q.nonce + 1n }, null));
  });

  it("must be signed by the keeper, for this wallet, and in the quote format", async () => {
    const e = await Env.create();
    const [user, other] = [e.wallet(), e.wallet()];
    const q = e.quote(user);
    await e.fails("BadQuote", user, e.signed(q, Keypair.generate()), e.ix.placeCall(q, null));
    // Someone else's quote: they can't place it, and it names them as the caller.
    const theirs = e.quote(other);
    await e.fails(/BadQuote|signature/, user, e.signed(theirs), e.ix.placeCall({ ...theirs, user: user.publicKey }, null));
    // A keeper signature over something that isn't a quote.
    const message = Buffer.concat([Buffer.from("something else"), encodeQuote(q).subarray(QUOTE_DOMAIN.length)]);
    await e.fails("BadQuote", user, e.signed(q, e.keeper, message), e.ix.placeCall(q, null));
  });

  it("must come in the instruction just before the call", async () => {
    const e = await Env.create();
    const user = e.wallet();
    const q = e.quote(user);
    await e.fails("MissingQuote", user, e.ix.placeCall(q, null));
    // A signature check that reads its bytes from another instruction doesn't count.
    const signed = e.signed(q);
    const elsewhere = Buffer.from(signed.data);
    elsewhere.writeUInt16LE(0, 4);
    await e.fails(/BadQuote|signature|precompile|InvalidAccountData|InvalidInstructionData/i, user, { ...signed, data: elsewhere }, e.ix.placeCall(q, null));
  });

  it("are good for one call only", async () => {
    const e = await Env.create();
    const user = e.wallet();
    const q = e.quote(user);
    await e.send(user, e.signed(q), e.ix.placeCall(q, null));
    await e.fails(/already in use/, user, e.signed(q), e.ix.placeCall(q, null));
  });
});

describe("settling", () => {
  it("a hit pays the stake not at risk plus at-risk × multiplier", async () => {
    const e = await Env.create();
    const user = e.wallet();
    const call = await e.place(user, { stake: sol(0.5), risk: 40, multiplierBps: 45_000 });
    // 0.3 kept back + 0.2 × 4.5
    expect(await e.hit(call)).toBe(sol(0.3) + sol(0.9));
    expect(e.call(call)).toMatchObject({ status: { hit: {} } });
    const h = e.house();
    expect([n(h.openStake), n(h.openLiability), n(h.calls), n(h.hits), n(h.totalPaid), n(h.totalHitAtRisk)]).toEqual([0n, 0n, 1n, 1n, sol(0.9), sol(0.2)]);
    // The vault paid 0.9 and kept the 0.2 at risk: 0.7 down.
    expect(e.capital()).toBe(sol(100) - sol(0.7));
    expect(n(e.exposure().paidToday)).toBe(sol(0.9));
  });

  it("a miss pays back the stake not at risk, and the vault keeps the rest", async () => {
    const e = await Env.create();
    const user = e.wallet();
    const call = await e.place(user, { stake: sol(0.5), risk: 40 });
    expect(await e.miss(call)).toBe(sol(0.3));
    expect(e.capital()).toBe(sol(100.2));
    expect(n(e.house().totalKept)).toBe(sol(0.2));
    expect(n(e.exposure().openLiability)).toBe(0n);
  });

  it("missing price data and voided calls pay the whole stake back, at any time", async () => {
    const e = await Env.create();
    const user = e.wallet();
    const [a, b] = [await e.place(user), await e.place(user)];
    expect(await e.settle(a, { refund: {} })).toBe(sol(0.5));
    expect(await e.settle(b, { void: {} })).toBe(sol(0.5));
    expect(e.call(b)).toMatchObject({ status: { void: {} } });
    expect(e.capital()).toBe(sol(100));
    expect(n(e.house().calls)).toBe(0n);
  });

  it("a collapse settles Down as a hit at once and Up as a miss at the deadline", async () => {
    const e = await Env.create();
    const user = e.wallet();
    const down = await e.place(user, { side: "down", targetPrice: 500_000n, duration: 6 * HOUR });
    const up = await e.place(user, { duration: 6 * HOUR });
    e.advance(40 * MIN);
    expect(await e.settle(down, { hit: { hitTs: e.now() - 60 } })).toBe(sol(0.25) + sol(0.75));
    await expect(e.settle(up, { miss: {} })).rejects.toThrow("TooEarly");
    expect(await e.miss(up)).toBe(sol(0.25));
  });

  it("a hit only counts from 15 minutes after the call until the deadline, and not in the future", async () => {
    const e = await Env.create();
    const user = e.wallet();
    const call = await e.place(user);
    const placed = e.call(call).placedTs.toNumber();
    e.advance(2 * HOUR);
    for (const hitTs of [placed + 15 * MIN - 1, placed + HOUR + 1, e.now() + 1]) {
      await expect(e.settle(call, { hit: { hitTs } })).rejects.toThrow("TooEarly");
    }
    await e.settle(call, { hit: { hitTs: placed + HOUR } });
    expect(e.call(call).hitTs.toNumber()).toBe(placed + HOUR);
  });

  it("only the keeper settles, once, and only to the caller", async () => {
    const e = await Env.create();
    const [user, thief] = [e.wallet(), e.wallet()];
    const call = await e.place(user);
    e.advance(HOUR);
    const epoch = 0;
    const ref = { key: call, user: user.publicKey, mint: e.mint };
    await e.fails("Unauthorized", thief, e.ix.settleCall(thief.publicKey, ref, epoch, { miss: {} }, false));
    await e.fails(/has.one/i, e.keeper, e.ix.settleCall(e.keeper.publicKey, { ...ref, user: thief.publicKey }, epoch, { miss: {} }, false));
    await e.settle(call, { miss: {} });
    await expect(e.settle(call, { refund: {} })).rejects.toThrow("NotOpen");
  });

  it("if the keeper never settles, anyone can refund the caller a day after the deadline", async () => {
    const e = await Env.create();
    const [user, anyone] = [e.wallet(), e.wallet()];
    const call = await e.place(user);
    const ref = { key: call, user: user.publicKey, mint: e.mint };
    e.setTime(e.call(call).deadlineTs.toNumber() + DAY - 1);
    await e.fails("TooEarly", anyone, e.ix.refundStaleCall(anyone.publicKey, ref, false));
    e.advance(1);
    const before = e.balance(user.publicKey);
    await e.send(anyone, e.ix.refundStaleCall(anyone.publicKey, ref, false));
    expect(e.balance(user.publicKey) - before).toBe(sol(0.5));
    expect(e.call(call)).toMatchObject({ status: { refunded: {} } });
    expect(n(e.house().openLiability)).toBe(0n);
  });

  it("returns a finished call's rent to the caller, not before", async () => {
    const e = await Env.create();
    const [user, keeper] = [e.wallet(), e.keeper];
    const call = await e.place(user);
    await e.fails("StillOpen", keeper, e.ix.closeCall(keeper.publicKey, call, user.publicKey));
    await e.miss(call);
    const before = e.balance(user.publicKey);
    await e.send(keeper, e.ix.closeCall(keeper.publicKey, call, user.publicKey));
    expect(e.balance(user.publicKey)).toBeGreaterThan(before);
    expect(e.exists(call)).toBe(false);
  });
});

describe("vault limits", () => {
  it("caps the multiplier at 15x, and needs more than 1x", async () => {
    const e = await Env.create();
    const user = e.wallet();
    await expect(e.place(user, { multiplierBps: 150_001, stake: sol(0.01) })).rejects.toThrow("MultiplierTooHigh");
    await expect(e.place(user, { multiplierBps: 10_000 })).rejects.toThrow("MultiplierTooHigh");
    await e.place(user, { multiplierBps: 150_000, stake: sol(0.01) });
  });

  it("pays at most 1% of the vault on one call", async () => {
    const e = await Env.create();
    const user = e.wallet();
    // 1 SOL at risk × 1.000001 is just over 1 SOL.
    await expect(e.place(user, { stake: sol(1), risk: 100, multiplierBps: 10_001 })).rejects.toThrow("PayoutTooLarge");
    await e.place(user, { stake: sol(0.5), risk: 100, multiplierBps: 20_000 });
  });

  it("pays at most a quarter of what it would cost to push the pool to the target", async () => {
    const e = await Env.create();
    const user = e.wallet();
    await expect(e.place(user, { maxPayout: sol(0.75) - 1n })).rejects.toThrow("PumpLimit");
    await e.place(user, { maxPayout: sol(0.75) });
  });

  it("keeps what's open on one token within 5% of the vault", async () => {
    const e = await Env.create();
    await e.setHouse({ maxTokenDailyBps: 10_000 });
    const user = e.wallet();
    // 0.75 SOL each: six fit in 5 SOL, the seventh doesn't.
    for (let i = 0; i < 6; i++) await e.place(user);
    await expect(e.place(user)).rejects.toThrow("TokenLimit");
    await e.place(user, { mint: Keypair.generate().publicKey });
  });

  it("keeps what's open on all calls within 30% of the vault", async () => {
    const e = await Env.create();
    const user = e.wallet();
    // 1 SOL each, on different tokens: thirty fit.
    for (let i = 0; i < 30; i++) await e.place(user, { mint: Keypair.generate().publicKey, stake: sol(0.5), risk: 100, multiplierBps: 20_000 });
    await expect(e.place(user, { mint: Keypair.generate().publicKey, stake: sol(0.01) })).rejects.toThrow("VaultLimit");
  });

  it("limits each token to 3% of the vault a day, paid and open together, and starts again the next day", async () => {
    const e = await Env.create();
    const user = e.wallet();
    const calls = [await e.place(user), await e.place(user), await e.place(user), await e.place(user)];
    // 3 SOL open on the token, so not even a small one more.
    await expect(e.place(user, { stake: sol(0.01) })).rejects.toThrow("DailyLimit");
    // Hits still count after they're paid.
    for (const c of calls) await e.hit(c);
    expect(n(e.exposure().paidToday)).toBe(sol(3));
    await expect(e.place(user, { stake: sol(0.01) })).rejects.toThrow("DailyLimit");
    // A new UTC day starts afresh.
    e.setTime((Math.floor(e.now() / DAY) + 1) * DAY);
    await e.place(user);
    expect(n(e.exposure().paidToday)).toBe(0n);
  });

  it("grows and shrinks with the vault's capital, not with the stakes it holds", async () => {
    const e = await Env.create({ vault: 50 });
    const user = e.wallet();
    // 1% of 50 SOL is 0.5 SOL.
    await expect(e.place(user)).rejects.toThrow("PayoutTooLarge");
    await e.send(e.admin, e.ix.deposit(e.admin.publicKey, sol(50)));
    await e.place(user);
  });

  it("can be paused, and only the admin changes the limits, within their maximums", async () => {
    const e = await Env.create();
    const user = e.wallet();
    await e.setHouse({ paused: true });
    await expect(e.place(user)).rejects.toThrow("Paused");
    const p = e.house().params;
    await e.fails("Unauthorized", user, e.ix.updateHouse(user.publicKey, { ...p, paused: false }));
    for (const bad of [{ maxMultiplierBps: 500_001 }, { maxMultiplierBps: 10_000 }, { maxPayoutBps: 0 }, { maxTotalOpenBps: 5_001 }, { maxTokenOpenBps: 50 }, { settleGrace: 60 },
      // 10% per call is for the devnet build only (feature "devnet"); this build stops at 5%.
      { maxPayoutBps: 1_000, maxTokenOpenBps: 1_000 }]) {
      await expect(e.setHouse({ ...bad, paused: false })).rejects.toThrow("InvalidParams");
    }
    await e.setHouse({ maxPayoutBps: 500, maxTokenOpenBps: 500, paused: false });
  });
});

describe("the vault", () => {
  it("takes deposits from anyone; only the admin withdraws, and never below what open calls could need", async () => {
    const e = await Env.create();
    const [user, someone] = [e.wallet(), e.wallet()];
    await e.send(someone, e.ix.deposit(someone.publicKey, sol(1)));
    expect(e.capital()).toBe(sol(101));
    await e.place(user);
    await e.fails("Unauthorized", user, e.ix.withdraw(user.publicKey, sol(1), user.publicKey));
    await e.fails("WouldUnderfund", e.admin, e.ix.withdraw(e.admin.publicKey, sol(101) - sol(0.75) + 1n, e.admin.publicKey));
    await e.send(e.admin, e.ix.withdraw(e.admin.publicKey, sol(100), e.admin.publicKey));
    expect(e.capital()).toBe(sol(1));
    // What's left still covers the open call.
    expect(await e.hit(pda.call(user.publicKey, 1n))).toBe(sol(0.25) + sol(0.75));
  });

  it("once a week, sends half of what's above the reserve target to the boost vault", async () => {
    const e = await Env.create({ vault: 300 });
    const anyone = e.wallet();
    await e.fails("TooEarly", anyone, e.ix.sweepSurplus(anyone.publicKey));
    e.advance(7 * DAY);
    const before = e.spare(pda.boostVault());
    await e.send(anyone, e.ix.sweepSurplus(anyone.publicKey));
    // The target is at least 100 SOL: half of the other 200.
    expect(e.spare(pda.boostVault()) - before).toBe(sol(100));
    expect(e.capital()).toBe(sol(200));
    await e.fails("TooEarly", anyone, e.ix.sweepSurplus(anyone.publicKey));
  });

  it("keeps twice the highest open liability of the last five weeks", async () => {
    const e = await Env.create({ vault: 1_000 });
    const user = e.wallet(1_000);
    // 30 calls paying 10 SOL each, on different tokens: 300 SOL open at once.
    const calls: PublicKey[] = [];
    for (let i = 0; i < 30; i++) calls.push(await e.place(user, { mint: Keypair.generate().publicKey, stake: sol(5), risk: 100, multiplierBps: 20_000 }));
    for (const c of calls) await e.settle(c, { refund: {} });
    e.advance(7 * DAY);
    await e.send(user, e.ix.sweepSurplus(user.publicKey));
    // Target 600 SOL: half of the 400 above it.
    expect(e.capital()).toBe(sol(800));
    // Five weeks on, that peak no longer counts and the target is back to 100 SOL.
    e.advance(35 * DAY);
    await e.send(user, e.ix.sweepSurplus(user.publicKey));
    expect(e.capital()).toBe(sol(450));
  });

  it("has nothing to sweep at or below the reserve target", async () => {
    const e = await Env.create();
    e.advance(7 * DAY);
    await e.fails("NothingToSweep", e.admin, e.ix.sweepSurplus(e.admin.publicKey));
  });
});

describe("leftovers from rounds", () => {
  const disc: Record<string, number[]> = {
    round: [87, 127, 165, 51, 73, 78, 116, 174], vault: [143, 169, 210, 32, 221, 123, 199, 119],
    market: [219, 190, 213, 55, 0, 227, 198, 154], position: [170, 188, 143, 228, 122, 64, 247, 208],
  };
  const account = (e: Env, kind: string, size: number, fill: (b: Buffer) => void = () => {}, extra = 0n) => {
    const key = Keypair.generate().publicKey;
    const data = Buffer.alloc(size);
    data.set(disc[kind]);
    fill(data);
    e.setAccount(key, PROGRAM_ID, data, false, extra);
    return key;
  };

  it("the admin closes them, returning rent to whoever paid it, and only when they hold nothing else", async () => {
    const e = await Env.create();
    const payer = e.wallet();
    const round = account(e, "round", 234, (b) => payer.publicKey.toBuffer().copy(b, 57));
    const vault = account(e, "vault", 8);
    const full = account(e, "vault", 8, () => {}, sol(1));
    const market = account(e, "market", 90);
    const position = account(e, "position", 135, (b) => { round.toBuffer().copy(b, 8); payer.publicKey.toBuffer().copy(b, 40); });
    const admin = e.admin.publicKey;
    const close = (target: PublicKey, to: PublicKey, r: PublicKey | null = null) => e.ix.closeLegacy(admin, target, to, r);

    await e.fails("Unauthorized", payer, e.ix.closeLegacy(payer.publicKey, round, payer.publicKey));
    await e.fails("Unauthorized", e.admin, close(round, admin));
    await e.fails("NotLegacy", e.admin, close(full, e.keeper.publicKey));
    await e.fails("NotLegacy", e.admin, close(position, payer.publicKey, round));
    await e.fails("NotLegacy", e.admin, close(pda.house(), admin));
    const before = e.balance(payer.publicKey);
    await e.send(e.admin, close(round, payer.publicKey));
    expect(e.balance(payer.publicKey)).toBeGreaterThan(before);
    await e.send(e.admin, close(vault, e.keeper.publicKey));
    await e.send(e.admin, close(market, e.keeper.publicKey));
    await e.send(e.admin, close(position, payer.publicKey, round));
    for (const k of [round, vault, market, position]) expect(e.exists(k)).toBe(false);
    expect(e.exists(full)).toBe(true);
  });
});
