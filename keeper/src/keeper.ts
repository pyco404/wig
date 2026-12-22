import { ComputeBudgetProgram, PublicKey } from "@solana/web3.js";
import { DAY, type Outcome, PRICE_SCALE, pda, quoteInstruction, WIG_PRICE_SCALE } from "@wig/client";
import type { CallRow, Chain } from "./chain";
import type { config as Config } from "./config";
import type { PriceHistory } from "./history";
import { changes, type HoldingStore, minimums } from "./holdings";
import { isLiquid, trackedSet } from "./listing";
import type { Check, Market } from "./market";
import { supply as mainnetSupply } from "./mainnet";
import { outcomesFrom, RULES, tierOf, type Tier, youngOutcomesFrom } from "./odds";
import type { OddsStore } from "./odds-store";
import { type CallRequest, callRoom, measure, measureYoung, type Market as Priced, oddsFor, type Odds, priceCall, type Refusal, type Room, signQuote } from "./quotes";
import { type FundingFlags, type Holders, screen, type TradeHistory } from "./screen";
import { judge, type Rules, type Verdict } from "./settle";
import type { TokenStore } from "./tokens";
import { isFalling, type SampleStore } from "./twap";

const log = (msg: string) => console.log(`${new Date().toISOString()} ${msg}`);
const message = (e: unknown) => (e instanceof Error ? e.message.split("\n")[0] : String(e));
const usd = (v: { toString(): string }) => Number(v.toString()) / PRICE_SCALE;
const short = (k: { toBase58(): string } | string) => (typeof k === "string" ? k : k.toBase58()).slice(0, 6);

/** Same answer for `ttl` ms, and concurrent requests share one lookup. A failure isn't remembered. */
export function remember<T>(load: (key: string) => Promise<T>, ttl: number) {
  const seen = new Map<string, { at: number; value: Promise<T> }>();
  return (k: string): Promise<T> => {
    const hit = seen.get(k);
    if (hit && Date.now() - hit.at < ttl) return hit.value;
    if (seen.size > 2000) seen.clear();
    const value = load(k);
    seen.set(k, { at: Date.now(), value });
    value.catch(() => seen.delete(k));
    return value;
  };
}

export type Services = {
  chain: Chain; samples: SampleStore; holdings: HoldingStore; market: Market; tokens: TokenStore; history: PriceHistory;
  odds: OddsStore; holders: Holders; trades: TradeHistory; funding: FundingFlags;
  /** Unix seconds. Tests replace it. */
  clock?: () => number;
  /** All of a token there is, in whole tokens. Mainnet's by default. */
  supply?: (mint: string) => Promise<number>;
};

/** Each public method is one job. A failure is logged and retried on the next pass. */
export class Keeper {
  /** Tokens sampled every minute, for their price history. */
  private tracked = new Set<string>();
  private open: CallRow[] = [];
  /** Tokens of open calls down more than half towards collapse, sampled more often. */
  private falling = new Set<string>();
  private sampledAt = new Map<string, number>();
  private voidCheckedAt = new Map<string, number>();
  private unsure = new Set<string>();
  private listAt = 0;
  private measureAt = 0;
  private snapshotAt: number | null = null;
  private solUsd = 0;
  private warmQueue: string[] = [];
  private s: Services;
  private clock: () => number;

  private checked: (mint: string) => Promise<Check>;
  private supplyOf: (mint: string) => Promise<number>;
  private screened: (key: string) => Promise<string | null>;
  private oddsOf: (mint: string) => Promise<Odds | Refusal>;

  constructor(services: Services, private cfg: typeof Config) {
    this.s = services;
    this.clock = services.clock ?? (() => Math.floor(Date.now() / 1000));
    this.checked = remember((m) => this.s.market.check(m), 10 * 60_000);
    this.supplyOf = remember(services.supply ?? mainnetSupply, 60 * 60_000);
    this.screened = remember(async (k) => {
      const [user, mint] = k.split(":");
      return screen(user, mint, this.isMajor(mint), this.s.holders, this.s.trades, this.clock());
    }, 60_000);
    this.oddsOf = remember(async (mint) => {
      const now = this.clock();
      const [m, room] = await Promise.all([this.pricing(mint, now), this.room(new PublicKey(mint))]);
      if ("error" in m) return m;
      const table = this.s.odds.table();
      if (!table) return { error: "Odds aren't ready yet." };
      return oddsFor(table, m, callRoom(m, room), now);
    }, 10_000);
  }

  private isMajor = (mint: string) => this.s.market.majors.includes(mint);

  private async attempt(what: string, run: () => Promise<unknown>) {
    try {
      await run();
      log(what);
      return true;
    } catch (e) {
      log(`FAILED ${what}: ${message(e)}`);
      return false;
    }
  }

  /** Runs a job for each item, several at a time, so one slow transaction doesn't hold up the rest. */
  private async each<T>(items: T[], job: (item: T) => Promise<unknown>) {
    const queue = items.values();
    await Promise.all(Array.from({ length: Math.max(1, this.cfg.concurrency) }, async () => {
      for (const item of queue) await job(item);
    }));
  }

  // ---- Prices ----

  /** Asks for prices and keeps the ones two sources agree on. Disputed ones are kept as evidence of a collapse. */
  private async ask(mints: string[], now: number) {
    if (!mints.length) return;
    const feed = await this.s.market.prices(mints);
    this.solUsd = feed.solUsd;
    for (const [mint, price] of feed.agreed) {
      this.s.samples.add(mint, now, price);
      this.sampledAt.set(mint, now);
    }
    for (const r of feed.rejected) {
      if (r.price && r.price.usd > 0 && r.reference && r.reference > 0) this.s.samples.dispute(r.mint, now, Math.max(r.price.usd, r.reference));
    }
  }

  /** Open calls' tokens: every `sampleSeconds`, as a hit is judged by a 5-minute TWAP of these. */
  async sampleOpen() {
    const now = this.clock();
    const due = [...new Set(this.open.map((c) => c.account.mint.toBase58()))]
      .filter((m) => now - (this.sampledAt.get(m) ?? 0) >= this.cfg.sampleSeconds / 2);
    await this.ask(due, now);
    this.noteFalling(now);
  }

  /** Tokens that might be dying, more often, so a rug that vanishes fast is still seen. */
  async sampleFalling() {
    if (!this.falling.size) return;
    const now = this.clock();
    await this.ask([...this.falling], now);
    this.noteFalling(now);
  }

  private noteFalling(now: number) {
    this.falling.clear();
    for (const c of this.open) {
      const mint = c.account.mint.toBase58();
      const [latest] = this.s.samples.last(mint, c.account.placedTs.toNumber(), now, 1);
      if (latest && now - latest.ts <= 30 && isFalling(latest.price, usd(c.account.entryPrice))) this.falling.add(mint);
    }
  }

  /** Tracked tokens, about once a minute, for the price history odds are measured from. */
  async sampleTracked() {
    const now = this.clock();
    const due = [...this.tracked].filter((m) => now - (this.sampledAt.get(m) ?? 0) >= this.cfg.historySeconds - 5);
    for (let i = 0; i < due.length; i += 49) await this.ask(due.slice(i, i + 49), now);
  }

  /** Backfills tracked tokens' history one at a time, so a caller's own request never waits behind a long queue. */
  async warmHistory() {
    const now = this.clock();
    if (!this.warmQueue.length) this.warmQueue = [...this.tracked];
    const mint = this.warmQueue.shift();
    if (mint) await this.s.history.ensure(mint, now, this.isMajor(mint) ? 75 : 25);
  }

  /** The 1-minute TWAP: the prices of the last minute, with a fresh one if the newest is older than 15 seconds. */
  private async entry(mint: string, now: number): Promise<number | null> {
    if (now - (this.sampledAt.get(mint) ?? 0) > 15) await this.ask([mint], now);
    const recent = this.s.samples.range(mint, now - 60, now);
    if (!recent.length || now - recent.at(-1)!.ts > 20) return null;
    return recent.reduce((sum, s) => sum + s.price, 0) / recent.length;
  }

  // ---- Quotes ----

  /** Everything a call on `mint` is priced from, or why it can't be called. */
  private async pricing(mint: string, now: number): Promise<Priced | Refusal> {
    const major = this.isMajor(mint);
    let liquidityUsd: number | null = null;
    if (!major) {
      const verdict = await this.checked(mint);
      if (!verdict.ok) return { error: verdict.reason };
      if (!isLiquid(verdict.token, this.cfg.callMinLiquidityUsd))
        return { error: `It has $${Math.round(verdict.token.liquidityUsd ?? 0).toLocaleString("en-US")} of liquidity. Calls need at least $${this.cfg.callMinLiquidityUsd.toLocaleString("en-US")}.` };
      liquidityUsd = verdict.token.liquidityUsd;
    }
    this.s.tokens.called(mint, now);
    if (!this.tracked.has(mint)) this.tracked.add(mint);
    const entry = await this.entry(mint, now);
    if (entry === null) return { error: "Its price sources disagree right now. Try again in a minute." };
    let tier: Tier = "majors";
    if (!major) {
      const fdv = entry * (await this.supplyOf(mint));
      if (fdv < this.cfg.minMarketCapUsd) return { error: `It's worth $${Math.round(fdv).toLocaleString("en-US")}. Calls need tokens worth at least $${this.cfg.minMarketCapUsd.toLocaleString("en-US")}.` };
      tier = tierOf(fdv);
    }
    const quoteReserveSol = liquidityUsd === null || !this.solUsd ? null : liquidityUsd / 2 / this.solUsd;
    // Tokens with less than a day of price history are priced from the pooled young-token bucket, after 2 hours.
    const born = major ? null : this.s.history.born(mint);
    if (born !== null && now - born < RULES.youngMaxBars * 300) {
      if (now - born < RULES.youngMinBars * 300)
        return { error: `It has ${Math.floor((now - born) / 60)} minutes of price history. Calls open once it has 2 hours of it.` };
      this.s.history.ensure(mint, now, 25).catch((e) => log(`FAILED backfill ${short(mint)}: ${message(e)}`));
      const moves = measureYoung(this.s.history, mint, born, now);
      if ("error" in moves) return moves;
      return { mint, tier: "young", major, entry, ...moves, quoteReserveSol };
    }
    const coverage = this.s.history.coverage(mint, now, major ? 865 : 288);
    if (coverage < 0.9) {
      // Fetched in the background: the caller tries again in a minute.
      this.s.history.ensure(mint, now, major ? 75 : 25).catch((e) => log(`FAILED backfill ${short(mint)}: ${message(e)}`));
      return { error: "Loading this token's price history. Try again in a minute." };
    }
    const moves = measure(this.s.history, mint, major, entry, now);
    if ("error" in moves) return moves;
    return { mint, tier, major, entry, ...moves, quoteReserveSol };
  }

  private async room(mint: PublicKey): Promise<Room> {
    const [{ house, capital }, [exposure]] = await Promise.all([this.s.chain.vault(), this.s.chain.exposures([mint])]);
    const today = Math.floor(this.clock() / DAY);
    const p = house.params;
    return {
      capital, open: BigInt(house.openLiability.toString()),
      tokenOpen: BigInt(exposure?.openLiability.toString() ?? 0),
      paidToday: exposure && exposure.day.toNumber() === today ? BigInt(exposure.paidToday.toString()) : 0n,
      params: {
        maxPayoutBps: p.maxPayoutBps, maxTokenOpenBps: p.maxTokenOpenBps, maxTotalOpenBps: p.maxTotalOpenBps,
        maxTokenDailyBps: p.maxTokenDailyBps, maxMultiplierBps: p.maxMultiplierBps, paused: p.paused,
      },
    };
  }

  /** The slider for a token: targets, chances, multipliers and the largest payout at each. */
  odds(mint: string) {
    return this.oddsOf(mint);
  }

  /** The odds a call would get, unsigned and for nobody in particular: what practice calls are priced at. */
  async price(r: Omit<CallRequest, "user" | "stake" | "risk">): Promise<{ entry: number; chance: number; multiplier: number } | Refusal> {
    const now = this.clock();
    const table = this.s.odds.table();
    if (!table) return { error: "Odds aren't ready yet." };
    const m = await this.pricing(r.mint.toBase58(), now);
    if ("error" in m) return m;
    const unlimited: Room = {
      capital: 10n ** 18n, open: 0n, tokenOpen: 0n, paidToday: 0n,
      params: { maxPayoutBps: 10_000, maxTokenOpenBps: 10_000, maxTotalOpenBps: 10_000, maxTokenDailyBps: 10_000, maxMultiplierBps: 1_000_000, paused: false },
    };
    const priced = priceCall(table, { ...m, quoteReserveSol: null }, { ...r, user: PublicKey.default, stake: 1n, risk: 100 }, unlimited, now, 0);
    return "error" in priced ? priced : { entry: m.entry, chance: priced.chance, multiplier: priced.multiplier };
  }

  /** A transaction placing one call, for the caller to sign: the keeper's signed quote, then the call. */
  async quote(r: CallRequest): Promise<{ transaction: string; lastValidBlockHeight: number; quote: Record<string, unknown> } | Refusal> {
    const mint = r.mint.toBase58(), user = r.user.toBase58();
    const now = await this.s.chain.now();
    const table = this.s.odds.table();
    if (!table) return { error: "Odds aren't ready yet." };
    const [m, room] = await Promise.all([this.pricing(mint, now), this.room(r.mint)]);
    if ("error" in m) return m;
    const priced = priceCall(table, m, r, room, now, this.cfg.quoteSeconds);
    if ("error" in priced) return priced;
    const blocked = await this.screened(`${user}:${mint}`);
    if (blocked) return { error: blocked };
    this.s.funding.note(user).catch((e) => log(`FAILED funding lookup ${short(user)}: ${message(e)}`));

    const q = priced.quote;
    const { message: msg, signature } = signQuote(this.s.chain.signer, q);
    const [holding] = await this.s.chain.program.account.holding.fetchMultiple([pda.holding(r.user)]);
    const wigMint = holding && !holding.amount.isZero() ? (await this.s.chain.config()).wigMint : null;
    const tx = await this.s.chain.unsigned(r.user,
      ComputeBudgetProgram.setComputeUnitLimit({ units: 120_000 }),
      quoteInstruction(this.s.chain.signer.publicKey, msg, signature),
      await this.s.chain.ix.placeCall(q, wigMint));
    this.s.odds.logQuote({
      nonce: q.nonce.toString(), ts: now, user, mint, side: r.side, entry: m.entry, target: r.target, hours: r.hours, tier: m.tier,
      z: priced.z, sigma: m.sigma, chance: priced.chance, multiplier: priced.multiplier, thin: priced.thin, stake: r.stake.toString(),
      risk: r.risk, maxPayout: q.maxPayout.toString(),
    });
    return {
      ...tx,
      quote: {
        entry: m.entry, target: r.target, chance: priced.chance, multiplier: priced.multiplier, expiresTs: q.expiresTs,
        nonce: q.nonce.toString(), call: pda.call(r.user, q.nonce).toBase58(), boost: wigMint !== null,
      },
    };
  }

  // ---- Calls ----

  /** Judges every open call from the prices seen, settles the ones that are decided, and voids calls whose caller traded. */
  async settleCalls() {
    const [open, now] = await Promise.all([this.s.chain.calls("open"), this.s.chain.now()]);
    this.open = open;
    for (const c of open) this.s.tokens.called(c.account.mint.toBase58(), now);
    if (!open.length) return;
    const [vault, house] = await Promise.all([this.s.chain.boostVault(), this.s.chain.house()]);
    const epoch = vault.currentEpoch.toNumber();
    const rules = {
      twapWindow: this.cfg.twapWindow, sampleSeconds: this.cfg.sampleSeconds, minHitDelay: house.params.minHitDelay.toNumber(),
      maxGap: this.cfg.maxGapSeconds, deadAfter: this.cfg.deadAfterSeconds,
    };
    await this.each(open, async (c) => {
      const v = this.verdict(c, now, rules);
      if (v.kind !== "wait") return this.settle(c, v, epoch, now);
      if (await this.traded(c, now)) await this.settle(c, { kind: "refund", why: "void" }, epoch, now, true);
    });
  }

  private verdict(c: CallRow, now: number, rules: Rules): Verdict {
    const a = c.account;
    const mint = a.mint.toBase58();
    const placed = a.placedTs.toNumber(), deadline = a.deadlineTs.toNumber();
    const samples = this.s.samples.range(mint, placed - rules.twapWindow, Math.min(now, deadline));
    const evidence = this.s.samples.evidence(mint, placed, now);
    return judge({ side: "up" in a.side ? "up" : "down", entry: usd(a.entryPrice), target: usd(a.targetPrice), placedTs: placed, deadlineTs: deadline }, samples, evidence, now, rules);
  }

  /** Whether the caller traded the call's token since placing it. Checked every few minutes per call. */
  private async traded(c: CallRow, now: number): Promise<boolean> {
    const key = c.key.toBase58();
    if (now - (this.voidCheckedAt.get(key) ?? 0) < this.cfg.voidCheckSeconds) return false;
    this.voidCheckedAt.set(key, now);
    const traded = await this.s.trades.traded(c.account.user.toBase58(), c.account.mint.toBase58(), c.account.placedTs.toNumber()).catch((e) => {
      log(`FAILED trade check for ${short(c.key)}: ${message(e)}`);
      return false as const;
    });
    if (traded === "unknown" && !this.unsure.has(key)) {
      this.unsure.add(key);
      log(`FLAG ${key}: its caller ${c.account.user} made too many transactions to check for trades in ${c.account.mint}`);
    }
    return traded === true;
  }

  private async settle(c: CallRow, v: Exclude<Verdict, { kind: "wait" }>, epoch: number, now: number, isVoid = false) {
    const a = c.account;
    const outcome: Outcome = isVoid ? { void: {} } : v.kind === "hit" ? { hit: { hitTs: v.at } } : v.kind === "miss" ? { miss: {} } : { refund: {} };
    const stake = BigInt(a.stake.toString()), atRisk = BigInt(a.atRisk.toString()), payout = BigInt(a.payout.toString());
    const paid = v.kind === "hit" ? stake - atRisk + payout : v.kind === "miss" ? stake - atRisk : stake;
    const status = isVoid ? "void" : v.kind === "refund" ? "refunded" : v.kind;
    const why = isVoid ? "the caller traded the token" : "why" in v ? v.why : "";
    const ref = { key: c.key, user: a.user, mint: a.mint };
    const done = await this.attempt(`${status} ${short(c.key)} on ${short(a.mint)} (${why}), paying ${Number(paid) / 1e9} SOL`, async () =>
      this.s.chain.send(await this.s.chain.ix.settleCall(this.s.chain.signer.publicKey, ref, epoch, outcome, !a.capacityReleased)));
    if (!done) return;
    this.s.odds.logResult({
      call: c.key.toBase58(), nonce: a.nonce.toString(), user: a.user.toBase58(), mint: a.mint.toBase58(), side: "up" in a.side ? "up" : "down",
      entry: usd(a.entryPrice), target: usd(a.targetPrice), placedTs: a.placedTs.toNumber(), deadlineTs: a.deadlineTs.toNumber(),
      chanceBps: a.chanceBps, multiplierBps: a.multiplierBps, status, why, hitTs: v.kind === "hit" ? v.at : null, settledTs: now,
      paid: paid.toString(), stake: stake.toString(), atRisk: atRisk.toString(), payout: payout.toString(),
    });
  }

  /**
   * Frees $WIG still reserved by hits whose boost can no longer be claimed, then closes finished calls after a week,
   * returning their rent to the callers. Their results stay in the keeper's log.
   */
  async closeCalls() {
    const { chain } = this.s;
    const me = chain.signer.publicKey;
    const now = await chain.now();
    const reserving = await chain.reservingCalls();
    const ids = [...new Set(reserving.flatMap((c) => (c.account.boostEpoch ? [c.account.boostEpoch.toNumber()] : [])))];
    const epochs = new Map((await chain.epochs(ids)).map((e, i) => [ids[i], e]));
    const due = reserving.filter((c) => {
      const id = c.account.boostEpoch?.toNumber();
      const e = id === undefined ? undefined : epochs.get(id);
      return id === undefined || (e && e.funded && (e.expired || now > e.claimDeadline.toNumber() || e.pot.isZero() || e.totalWeight.isZero()));
    });
    for (let i = 0; i < due.length; i += 5) {
      const batch = due.slice(i, i + 5);
      await this.attempt(`release $WIG reserved by ${batch.length} calls`, async () =>
        chain.send(...(await Promise.all(batch.map((c) => chain.ix.releaseCapacity(me, c.key, c.account.user, c.account.boostEpoch?.toNumber() ?? null))))));
    }
    const finished = (await Promise.all((["hit", "miss", "refunded", "void"] as const).map((s) => chain.calls(s)))).flat()
      .filter((c) => c.account.capacityReleased && now - c.account.settledTs.toNumber() >= this.cfg.closeAfterSeconds);
    for (let i = 0; i < finished.length; i += 8) {
      const batch = finished.slice(i, i + 8);
      await this.attempt(`close ${batch.length} finished calls`, async () =>
        chain.send(...(await Promise.all(batch.map((c) => chain.ix.closeCall(me, c.key, c.account.user))))));
    }
    // Long enough for the weekly odds refresh: 7 days of calls, their 24h deadlines and 72h of trend before them.
    this.s.samples.prune(now - 12 * DAY);
    this.s.history.prune(now - 40 * DAY);
  }

  // ---- The vault and the odds ----

  /** Sends the vault's surplus share to the boost pot, once a week. */
  async sweepSurplus() {
    const { house } = await this.s.chain.vault();
    const now = await this.s.chain.now();
    if (now < house.lastSweepTs.toNumber() + house.params.sweepInterval.toNumber()) return;
    await this.attempt("sweep the vault's surplus to the boost pot", async () =>
      this.s.chain.send(await this.s.chain.ix.sweepSurplus(this.s.chain.signer.publicKey)).catch((e) => {
        // Below the reserve target there's nothing to send; try again next week rather than every hour.
        if (/NothingToSweep/.test(String(e))) return log("No surplus above the reserve target this week.");
        throw e;
      }));
  }

  /** Rebuilds the odds table once a week, from 30 days of outcomes: the keeper's own prices, and the seed until those cover it. */
  async refreshOdds() {
    const now = this.clock();
    const table = this.s.odds.table();
    if (table && now - table.built < this.cfg.oddsRefreshSeconds) return;
    let added = 0;
    for (const mint of this.s.samples.mints(now - 11 * DAY)) {
      const major = this.isMajor(mint);
      const count = 11 * 288;
      const { end, prices } = this.s.history.bars(mint, now, count);
      const supply = major ? 0 : await this.supplyOf(mint).catch(() => 0);
      if (!major && !supply) continue;
      const out = outcomesFrom(mint, prices, end, (p) => (major ? "majors" : p * supply >= this.cfg.minMarketCapUsd ? tierOf(p * supply) : null));
      this.s.odds.addOutcomes(out, "keeper");
      added += out.length;
    }
    // Tokens seen from their start: their first day, pooled as young.
    for (const { mint, ts } of this.s.history.bornSince(now - 11 * DAY)) {
      const supply = await this.supplyOf(mint).catch(() => 0);
      if (!supply) continue;
      const count = Math.ceil((now - ts) / 300) + 1;
      const { end, prices } = this.s.history.bars(mint, now, count);
      const first = prices.findIndex(Number.isFinite);
      if (first < 0) continue;
      const out = youngOutcomesFrom(mint, prices, end, first, (p) => (p * supply >= this.cfg.minMarketCapUsd ? "young" : null));
      this.s.odds.addOutcomes(out, "keeper");
      added += out.length;
    }
    const next = this.s.odds.rebuild(now - 30 * DAY, now);
    const c = this.s.odds.calibration();
    log(`Odds rebuilt: ${added} new outcomes, ${Object.keys(next.points).length} buckets. Settled calls so far: ${c.calls}, shown ${(c.shown * 100).toFixed(1)}%, hit ${c.calls ? ((c.hits / c.calls) * 100).toFixed(1) : "-"}%`);
  }

  // ---- Tokens ----

  /** Refreshes the automatically tracked tokens once an hour. A failed refresh is retried on the next pass. */
  async refreshListing() {
    const now = this.clock();
    const { market, tokens } = this.s;
    await market.learn([...new Set(this.open.map((c) => c.account.mint.toBase58()))]);
    const known = tokens.all();
    const liquid = (m: string) => isLiquid(known.get(m), this.cfg.minLiquidityUsd);
    this.tracked = new Set(trackedSet(market.majors, tokens.calls(), tokens.auto(), liquid, now, this.cfg.callTrackingSeconds, this.cfg.maxTracked));
    for (const c of this.open) this.tracked.add(c.account.mint.toBase58());
    tokens.setListed([...this.tracked]);
    if (Date.now() >= this.measureAt) {
      const recent = [...tokens.calls()].filter(([, at]) => now - at < this.cfg.callTrackingSeconds).map(([m]) => m);
      await market.measure([...new Set([...tokens.auto(), ...recent])]);
      this.measureAt = Date.now() + this.cfg.liquiditySeconds * 1000;
    }
    if (Date.now() < this.listAt) return;
    const candidates = await market.candidates();
    // Only track what passes the price check.
    const pick = async (mints: string[], most: number) => {
      const out: string[] = [];
      for (let i = 0; i < mints.length && out.length < most; i += 49) {
        const { agreed } = await market.prices(mints.slice(i, i + 49));
        out.push(...mints.slice(i, i + 49).filter((m) => agreed.has(m)));
      }
      return out.slice(0, most);
    };
    const [fresh, established] = [await pick(candidates.new, this.cfg.newTokens), await pick(candidates.established, this.cfg.establishedTokens)];
    tokens.setAuto([...fresh, ...established]);
    this.listAt = Date.now() + this.cfg.listingSeconds * 1000;
    log(`Auto-tracking ${fresh.length} new, ${established.length} established and ${market.majors.length} major tokens`);
  }

  /** Whether a token can be called, and if not, why. */
  async check(mint: string): Promise<Check> {
    if (this.isMajor(mint)) return this.s.market.check(mint);
    const verdict = await this.checked(mint);
    if (verdict.ok && !isLiquid(verdict.token, this.cfg.callMinLiquidityUsd))
      return { ok: false, reason: `It has $${Math.round(verdict.token.liquidityUsd ?? 0).toLocaleString("en-US")} of liquidity. Calls need at least $${this.cfg.callMinLiquidityUsd.toLocaleString("en-US")}.` };
    return verdict;
  }

  // ---- $WIG ----

  /**
   * Snapshots everyone's $WIG about once an hour and posts each wallet's 24h minimum. The moment is random
   * within half an hour of due, so nobody can hold $WIG just for the snapshots.
   */
  async trackHoldings() {
    const { chain, holdings } = this.s;
    const { snapshotSeconds, holdWindow, minHolding } = this.cfg;
    const now = await chain.now();
    const { wigMint, wigPrice, wigDecimals } = await chain.config();
    const mint = wigMint.toBase58();
    const last = holdings.latest(mint);
    if (last !== null) {
      this.snapshotAt ??= last + Math.round(snapshotSeconds * (0.5 + Math.random()));
      if (now < this.snapshotAt) return;
    }
    const posted = await chain.holdings();
    const earlier = holdings.all(mint);
    const known = new Set([...posted.keys(), ...(earlier.at(-1)?.balances.keys() ?? [])]);
    const { balances, full } = await chain.wigBalances(wigMint, [...known]);
    const snapshot = { ts: now, balances };
    holdings.add(mint, snapshot);
    holdings.prune(now - 3 * holdWindow);
    this.snapshotAt = null;
    log(`$WIG snapshot: ${balances.size} wallets${full ? "" : ". This RPC can't list every holder, so wallets that never called may be missing"}`);

    const price = BigInt(wigPrice.toString());
    if (price === 0n) return;
    const threshold = (minHolding * 10n ** BigInt(wigDecimals) * BigInt(WIG_PRICE_SCALE)) / price;
    const due = changes(minimums([...earlier, snapshot], now, holdWindow, snapshotSeconds), posted, threshold);
    const me = chain.signer.publicKey;
    const post = (batch: typeof due) => async () =>
      chain.send(...(await Promise.all(batch.map(({ user, amount, close }) =>
        close ? chain.ix.closeHolding(me, new PublicKey(user)) : chain.ix.setHolding(me, new PublicKey(user), amount)))));
    for (let i = 0; i < due.length; i += 8) {
      const batch = due.slice(i, i + 8);
      if (await this.attempt(`post 24h $WIG minimum of ${batch.length} wallets`, post(batch))) continue;
      // One wallet can fail alone, for example by placing a call while its holding is being closed.
      for (const one of batch) await this.attempt(`post 24h $WIG minimum of ${one.user}`, post([one]));
    }
  }

  async runEpochs() {
    const { chain } = this.s;
    const me = chain.signer.publicKey;
    const now = await chain.now();
    let current = (await chain.boostVault()).currentEpoch.toNumber();
    const [epoch] = await chain.epochs([current]);
    if (epoch && now >= epoch.endTs.toNumber()) {
      if (await this.attempt(`close epoch ${current}`, async () => chain.send(await chain.ix.closeEpoch(me, current)))) current += 1;
    }
    // Look back far enough to cover the 7 day claim window.
    const ids = Array.from({ length: 12 }, (_, i) => current - 1 - i).filter((id) => id >= 0).reverse();
    const past = await chain.epochs(ids);
    for (const [i, e] of past.entries()) {
      if (!e) continue;
      const id = ids[i];
      if (!e.funded) await this.attempt(`fund epoch ${id}`, async () => chain.send(await chain.ix.fundEpoch(me, id)));
      else if (!e.expired && now > e.claimDeadline.toNumber())
        await this.attempt(`expire epoch ${id}`, async () => chain.send(await chain.ix.expireEpoch(me, id)));
    }
  }

  async postWigPrice() {
    let sol = this.cfg.wigPriceSol;
    if (this.cfg.wigPriceMint) {
      const { agreed, solUsd } = await this.s.market.prices([this.cfg.wigPriceMint]);
      const price = agreed.get(this.cfg.wigPriceMint);
      if (!price) return log("$WIG price skipped: sources missing or disagree");
      sol = price / solUsd;
    }
    const price = BigInt(Math.round(sol * 1e9 * WIG_PRICE_SCALE));
    if (price === 0n) return;
    const old = BigInt((await this.s.chain.config()).wigPrice.toString());
    const moved = old === 0n ? 1 : Math.abs(Number(price - old)) / Number(old);
    if (moved < 0.01) return;
    await this.attempt(`post $WIG price ${sol} SOL`, async () =>
      this.s.chain.send(await this.s.chain.ix.setWigPrice(this.s.chain.signer.publicKey, price)));
  }

  /** Runs `job` forever, waiting `seconds` between passes. */
  async every(seconds: number, name: string, job: () => Promise<unknown>) {
    for (;;) {
      const started = Date.now();
      await job().catch((e) => log(`FAILED ${name}: ${message(e)}`));
      await new Promise((r) => setTimeout(r, Math.max(0, seconds * 1000 - (Date.now() - started))));
    }
  }

  run() {
    const { sampleSeconds, fallingSeconds, historySeconds, snapshotSeconds } = this.cfg;
    return Promise.all([
      this.every(sampleSeconds, "calls", () => this.settleCalls()),
      this.every(sampleSeconds, "sample", () => this.sampleOpen()),
      this.every(fallingSeconds, "falling", () => this.sampleFalling()),
      this.every(historySeconds, "history", () => this.sampleTracked()),
      this.every(15, "backfill", () => this.warmHistory()),
      this.every(60, "listing", () => this.refreshListing()),
      this.every(300, "close", () => this.closeCalls()),
      this.every(3600, "sweep", () => this.sweepSurplus()),
      this.every(3600, "odds", () => this.refreshOdds()),
      this.every(Math.min(60, snapshotSeconds / 4), "holdings", () => this.trackHoldings()),
      this.every(30, "epochs", () => this.runEpochs()),
      this.every(60, "wig price", () => this.postWigPrice()),
    ]);
  }
}
