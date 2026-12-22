import { PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { type Category, DAY, type StatusName, variant, durationLabel, EXPIRIES, pda, PRICE_SCALE, refundDelay, type SideName, WIG_PRICE_SCALE } from "@wig/client";
import type { Chain, RoundRow } from "./chain";
import type { config as Config } from "./config";
import { changes, type HoldingStore, minimums } from "./holdings";
import { nextAction, needsSamples } from "./lifecycle";
import type { Check, Market } from "./market";
import { isLiquid, trackedSet } from "./listing";
import type { TokenStore } from "./tokens";
import { deadPrice, isCollapsed, isFalling, sampling, type SampleStore, toOnChain, twap } from "./twap";
import type { VolumeStore } from "./volume";

const log = (msg: string) => console.log(`${new Date().toISOString()} ${msg}`);
const message = (e: unknown) => (e instanceof Error ? e.message.split("\n")[0] : String(e));

export type OpenRequest = { mint: PublicKey; duration: number; user: PublicKey; side: SideName; stake: bigint; risk: number; holds: boolean };

/** Each public method is one job. A failure is logged and retried on the next pass. */
export class Keeper {
  /** Mints that get rolling rounds. */
  private tracked = new Set<string>();
  private categories = new Map<string, Category>();
  /** When each token was last sampled. */
  private sampledAt = new Map<string, number>();
  /** When each token was last asked for, whether or not a price came back. */
  private askedAt = new Map<string, number>();
  /** Tokens whose last sample was dropped. */
  private dropped = new Set<string>();
  /** Tokens of running rounds that are down more than 50% and not yet confirmed dead. */
  private falling = new Set<string>();
  /**
   * Rounds from before the caps that the program can't read any more, so can't cancel. Only ones from versions that are
   * gone, for expiries no token offers; none has calls.
   */
  private unreadable = new Set<string>();
  /** Callers seen in each live round, to notice new calls. */
  private callers = new Map<string, number>();
  private listAt = 0;
  private measureAt = 0;
  private live: RoundRow[] = [];
  private warned = new Set<string>();
  /** When to take the next $WIG snapshot. */
  private snapshotAt: number | null = null;

  constructor(
    private chain: Chain,
    private store: SampleStore,
    private holdings: HoldingStore,
    private market: Market,
    private tokens: TokenStore,
    private volume: VolumeStore,
    private cfg: typeof Config,
  ) {
    this.categorize(tokens.all());
  }

  private categorize(known: ReturnType<TokenStore["all"]>) {
    this.categories = new Map([...known].map(([m, t]) => [m, t.category]));
  }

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

  private name = (r: RoundRow) =>
    `${r.account.mint.toBase58().slice(0, 6)} ${durationLabel(r.account.duration.toNumber())} #${r.account.id}`;

  private category = (mint: string): Category => this.categories.get(mint) ?? "new";
  private expiries = (mint: string) => this.cfg.expiries[this.category(mint)];

  async sample() {
    const now = await this.chain.now();
    const mints = [
      ...new Set(
        this.live
          .filter((r) => {
            const { window, every } = sampling(r.account.duration.toNumber(), this.cfg);
            // Passes aren't exactly on time, so one that comes a little early still counts.
            const due = now - (this.sampledAt.get(r.account.mint.toBase58()) ?? 0) >= every - this.cfg.sampleSeconds / 2;
            return (due && needsSamples(r.account, now, window, this.cfg.sampleSeconds)) || this.needsWatching(r, now);
          })
          .map((r) => r.account.mint.toBase58()),
      ),
    ];
    if (mints.length) await this.ask(mints, now);
    this.noteFalling(now);
  }

  /** Samples tokens that might be dying more often than the usual pass. */
  async sampleFalling() {
    if (!this.falling.size) return;
    const now = await this.chain.now();
    await this.ask([...this.falling], now);
    this.noteFalling(now);
  }

  private noteFalling(now: number) {
    this.falling.clear();
    for (const r of this.live) {
      if (!("locked" in r.account.status)) continue;
      const mint = r.account.mint.toBase58();
      const [lock, start] = [r.account.lockTs.toNumber(), this.startPrice(r)];
      const [latest] = this.store.last(mint, lock, now, 1);
      // Only while it still has a price: a token that went silent is decided by what was seen.
      if (latest && now - latest.ts <= 3 * this.cfg.watchSeconds && isFalling(latest.price, start) && deadPrice(this.store, mint, start, lock, now, now) === null)
        this.falling.add(mint);
    }
  }

  private async ask(mints: string[], now: number) {
    const { agreed, rejected } = await this.market.prices(mints);
    for (const mint of mints) this.askedAt.set(mint, now);
    for (const [mint, price] of agreed) {
      this.store.add(mint, now, price);
      this.dropped.delete(mint);
      // A dropped sample is tried again on the next pass.
      this.sampledAt.set(mint, now);
    }
    for (const r of rejected) {
      if (r.price && r.price.usd > 0 && r.reference && r.reference > 0) this.store.dispute(r.mint, now, Math.max(r.price.usd, r.reference));
      // A dead token stays without a price for the rest of its rounds.
      if (this.dropped.has(r.mint)) continue;
      this.dropped.add(r.mint);
      log(`Sample dropped for ${r.mint.slice(0, 6)}: ${`${r.price?.source ?? "Price"} ${r.price?.usd ?? "none"} vs reference ${r.reference ?? "none"}`}`);
    }
  }

  private startPrice = (r: RoundRow) => Number(r.account.startPrice.toString()) / PRICE_SCALE;

  /**
   * Running rounds are also sampled between their deadlines, only to know how a token was doing if its price goes
   * missing. One that is falling is also sampled by `sampleFalling`, as its price may not last.
   */
  private needsWatching(r: RoundRow, now: number): boolean {
    if (!("locked" in r.account.status)) return false;
    const mint = r.account.mint.toBase58();
    const { watchSeconds, sampleSeconds } = this.cfg;
    return now - (this.askedAt.get(mint) ?? 0) >= watchSeconds - sampleSeconds / 2;
  }

  /** The end price of a round whose token collapsed and then lost its price. Null for any other missing price. */
  private collapsed(r: RoundRow, now: number): bigint | null {
    const { mint, lockTs, endTs, maxMoveBps } = r.account;
    const price = maxMoveBps > 0 ? deadPrice(this.store, mint.toBase58(), this.startPrice(r), lockTs.toNumber(), endTs.toNumber(), now) : null;
    // The program takes no price of zero.
    return price === null ? null : toOnChain(price) || 1n;
  }

  private price(r: RoundRow, at: number, missing = `It can be refunded ${refundDelay(r.account.duration.toNumber()) / 3600}h after the deadline.`): bigint | null {
    const { window, every } = sampling(r.account.duration.toNumber(), this.cfg);
    const samples = this.store.range(r.account.mint.toBase58(), at - window, at);
    const value = twap(samples, at, window, every);
    if (value === null || toOnChain(value) === 0n) {
      const id = `${r.key}:${at}`;
      if (!this.warned.has(id)) {
        log(`No reliable TWAP for ${this.name(r)} (${samples.length} samples). ${missing}`);
        this.warned.add(id);
      }
      return null;
    }
    return toOnChain(value);
  }

  async advanceRounds() {
    const [open, locked, now] = await Promise.all([
      this.chain.rounds("open"), this.chain.rounds("locked"), this.chain.now(),
    ]);
    this.live = [...open, ...locked];
    this.track(now);
    this.noteCalls(now);
    await this.each(this.live, (r) => this.advance(r, now));
  }

  /** Runs a job for each item, several at a time, so one slow transaction doesn't hold up every other round. */
  private async each<T>(items: T[], job: (item: T) => Promise<unknown>) {
    const queue = items.values();
    await Promise.all(Array.from({ length: Math.max(1, this.cfg.concurrency) }, async () => {
      for (const item of queue) await job(item);
    }));
  }

  /** Records when each token was last called, from the change in its rounds' caller counts. */
  private noteCalls(now: number) {
    const before = this.callers;
    this.callers = new Map(this.live.map((r) => [r.key.toBase58(), r.account.upCount + r.account.downCount]));
    for (const r of this.live) {
      const [key, count] = [r.key.toBase58(), r.account.upCount + r.account.downCount];
      if (!count || count === before.get(key)) continue;
      this.record(r);
      // After a restart the time of the last call isn't known, only that it came after the round opened.
      this.tokens.called(r.account.mint.toBase58(), before.has(key) || now < r.account.openTs.toNumber() + 60 ? now : r.account.openTs.toNumber());
    }
  }

  private record(r: RoundRow) {
    this.volume.record(r, this.category(r.account.mint.toBase58()));
  }

  private track(now: number) {
    const { callTrackingSeconds, maxTracked, minLiquidityUsd } = this.cfg;
    const known = this.tokens.all();
    this.categorize(known);
    const next = trackedSet(this.market.majors, this.tokens.calls(), this.tokens.auto(), (m) => isLiquid(known.get(m), minLiquidityUsd), now, callTrackingSeconds, maxTracked);
    if (next.length === this.tracked.size && next.every((m) => this.tracked.has(m))) return;
    this.tracked = new Set(next);
    this.tokens.setListed(next);
  }

  /**
   * Ends a round's calling phase and opens the next round in the same transaction, so a listed token always
   * has a round taking calls. If that fails, the round is still locked or cancelled on its own, and
   * createRounds opens the next one.
   */
  private async roll(what: string, r: RoundRow, end: TransactionInstruction): Promise<boolean> {
    const { chain } = this;
    const [mint, duration, id] = [r.account.mint, r.account.duration.toNumber(), r.account.id.toNumber() + 1];
    if (this.tracked.has(mint.toBase58()) && this.expiries(mint.toBase58()).includes(duration)) {
      const open = await chain.ix.createRound(chain.signer.publicKey, mint, this.category(mint.toBase58()), duration, id);
      if (await this.attempt(`${what}, open #${id}`, () => chain.send(end, open))) return true;
    }
    return this.attempt(what, () => chain.send(end));
  }

  private async advance(r: RoundRow, now: number) {
    const { chain } = this;
    const me = chain.signer.publicKey;
    const ref = { key: r.key, mint: r.account.mint, duration: r.account.duration.toNumber() };
    const rolls = "open" in r.account.status;
    const settle = async (price: bigint, why = "") => this.attempt(`settle ${this.name(r)} at ${price} (start ${r.account.startPrice})${why}`, async () => {
      const epoch = (await chain.boostVault()).currentEpoch.toNumber();
      await chain.send(await chain.ix.settleRound(me, r.key, epoch, price));
    });
    const DEAD = ", its last price: the token collapsed and then had none";
    switch (nextAction(r.account, now, this.cfg.retentionDays * DAY)) {
      case "cancel": {
        const key = r.key.toBase58();
        const legacy = r.account.maxMoveBps === 0;
        if (legacy && this.unreadable.has(key)) break;
        // If the keeper was down, a dead token's round is still settled rather than refunded.
        const dead = rolls ? null : this.collapsed(r, now);
        if (dead !== null) await settle(dead, DEAD);
        else if (legacy && !(rolls ? await this.roll(`cancel ${this.name(r)}`, r, await chain.ix.cancelRound(me, ref))
          : await this.attempt(`cancel ${this.name(r)}`, async () => chain.send(await chain.ix.cancelRound(me, ref))))) {
          this.unreadable.add(key);
          log(`Giving up on ${this.name(r)}: the program can't read rounds this old. It has ${r.account.upCount + r.account.downCount} calls.`);
        } else if (legacy) break;
        else if (rolls) await this.roll(`cancel ${this.name(r)}`, r, await chain.ix.cancelRound(me, ref));
        else await this.attempt(`cancel ${this.name(r)}`, async () => chain.send(await chain.ix.cancelRound(me, ref)));
        break;
      }
      case "lock": {
        const price = this.price(r, r.account.lockTs.toNumber());
        if (price !== null)
          await this.roll(`lock ${this.name(r)} at ${price}`, r, await chain.ix.lockRound(me, ref, price));
        break;
      }
      case "settle": {
        const end = r.account.endTs.toNumber();
        const dead = this.collapsed(r, now);
        const price = this.price(r, end, dead === null ? undefined : "The token had collapsed, so it settles at its last price unless that recovers.");
        if (price !== null) await settle(price);
        // Leaves time for the price to come back, in case it was only the source that failed.
        else if (dead !== null && now >= end + sampling(r.account.duration.toNumber(), this.cfg).window) await settle(dead, DEAD);
        break;
      }
      case "close":
        await this.attempt(`close ${this.name(r)}`, async () =>
          chain.send(await chain.ix.closeRound(me, r.key, r.account.rentPayer)));
    }
  }

  /**
   * Frees $WIG reserved by calls that can no longer earn boost: those of finished rounds that didn't win, and wins
   * whose boost can't be claimed any more. Mirrors release_capacity.
   */
  async releaseCapacity() {
    const reserving = await this.chain.reservingPositions();
    if (!reserving.length) return;
    const keys = [...new Set(reserving.map((p) => p.round.toBase58()))];
    const rounds = new Map((await this.chain.program.account.round.fetchMultiple(keys)).map((r, i) => [keys[i], r]));
    const ids = [...new Set([...rounds.values()].flatMap((r) => (r?.boostEpoch ? [r.boostEpoch.toNumber()] : [])))];
    const epochs = new Map((await this.chain.epochs(ids)).map((e, i) => [ids[i], e]));
    const now = await this.chain.now();
    const due = reserving.flatMap((p) => {
      const r = rounds.get(p.round.toBase58());
      if (!r) return [{ p, epoch: null }];
      const status = variant<StatusName>(r.status);
      if (status === "open" || status === "locked") return [];
      const won = (status === "upWon" && "up" in p.side) || (status === "downWon" && "down" in p.side);
      if (!won) return [{ p, epoch: null }];
      const id = r.boostEpoch?.toNumber();
      const e = id === undefined ? undefined : epochs.get(id);
      const over = e && e.funded && (e.expired || now > e.claimDeadline.toNumber() || e.pot.isZero() || e.totalWeight.isZero());
      return over ? [{ p, epoch: id! }] : [];
    });
    const me = this.chain.signer.publicKey;
    for (let i = 0; i < due.length; i += 5) {
      const batch = due.slice(i, i + 5);
      await this.attempt(`release $WIG reserved by ${batch.length} calls`, async () =>
        this.chain.send(...(await Promise.all(batch.map(({ p, epoch }) => this.chain.ix.releaseCapacity(me, p.round, p.user, epoch))))));
    }
  }

  /**
   * Snapshots everyone's $WIG about once an hour and posts each wallet's 24h minimum. The moment is random
   * within half an hour of due, so nobody can hold $WIG just for the snapshots.
   */
  async trackHoldings() {
    const { snapshotSeconds, holdWindow, minHolding } = this.cfg;
    const now = await this.chain.now();
    const { wigMint, wigPrice, wigDecimals } = await this.chain.config();
    const mint = wigMint.toBase58();
    const last = this.holdings.latest(mint);
    if (last !== null) {
      this.snapshotAt ??= last + Math.round(snapshotSeconds * (0.5 + Math.random()));
      if (now < this.snapshotAt) return;
    }
    const posted = await this.chain.holdings();
    const earlier = this.holdings.all(mint);
    const known = new Set([...posted.keys(), ...(earlier.at(-1)?.balances.keys() ?? [])]);
    const { balances, full } = await this.chain.wigBalances(wigMint, [...known]);
    const snapshot = { ts: now, balances };
    this.holdings.add(mint, snapshot);
    this.holdings.prune(now - 3 * holdWindow);
    this.snapshotAt = null;
    log(`$WIG snapshot: ${balances.size} wallets${full ? "" : ". This RPC can't list every holder, so wallets that never called may be missing"}`);

    const price = BigInt(wigPrice.toString());
    if (price === 0n) return;
    const threshold = (minHolding * 10n ** BigInt(wigDecimals) * BigInt(WIG_PRICE_SCALE)) / price;
    const due = changes(minimums([...earlier, snapshot], now, holdWindow, snapshotSeconds), posted, threshold);
    const me = this.chain.signer.publicKey;
    const post = (batch: typeof due) => async () =>
      this.chain.send(...(await Promise.all(batch.map(({ user, amount, close }) =>
        close ? this.chain.ix.closeHolding(me, new PublicKey(user)) : this.chain.ix.setHolding(me, new PublicKey(user), amount)))));
    for (let i = 0; i < due.length; i += 8) {
      const batch = due.slice(i, i + 8);
      if (await this.attempt(`post 24h $WIG minimum of ${batch.length} wallets`, post(batch))) continue;
      // One wallet can fail alone, for example by placing a call while its holding is being closed.
      for (const one of batch) await this.attempt(`post 24h $WIG minimum of ${one.user}`, post([one]));
    }
  }

  /** Reclaims rent from empty and long-finished rounds. */
  async cleanUp() {
    const now = await this.chain.now();
    for (const status of ["cancelled", "upWon", "downWon", "flat"] as const) {
      for (const r of await this.chain.rounds(status)) {
        // Catches rounds that ran while the keeper was down.
        if (r.account.upCount + r.account.downCount) this.record(r);
        await this.advance(r, now);
      }
    }
    // Long enough to show how a token did over the longest round.
    this.store.prune(now - 9 * DAY);
  }

  /** Refreshes the automatically tracked tokens once an hour. A failed refresh is retried on the next pass. */
  async refreshListing() {
    await this.market.learn([...new Set(this.live.map((r) => r.account.mint.toBase58()))]);
    if (Date.now() >= this.measureAt) {
      const { callTrackingSeconds, liquiditySeconds, minLiquidityUsd } = this.cfg;
      // Tokens under the floor are measured too, so one that recovers comes back.
      const recent = [...this.tokens.calls()].filter(([, at]) => Date.now() / 1000 - at < callTrackingSeconds).map(([m]) => m);
      const mints = [...new Set([...this.tokens.auto(), ...recent])];
      await this.market.measure(mints);
      this.measureAt = Date.now() + liquiditySeconds * 1000;
      const known = this.tokens.all();
      const thin = mints.filter((m) => this.tracked.has(m) && !isLiquid(known.get(m), minLiquidityUsd));
      if (thin.length) log(`Below $${minLiquidityUsd} liquidity, no new rounds: ${thin.map((m) => m.slice(0, 6)).join(", ")}`);
    }
    if (Date.now() < this.listAt) return;
    const candidates = await this.market.candidates();
    // Only track what passes the price check, or its rounds could never settle.
    const pick = async (mints: string[], most: number) => {
      const out: string[] = [];
      for (let i = 0; i < mints.length && out.length < most; i += 49) {
        const { agreed } = await this.market.prices(mints.slice(i, i + 49));
        out.push(...mints.slice(i, i + 49).filter((m) => agreed.has(m)));
      }
      return out.slice(0, most);
    };
    const [fresh, established] = [await pick(candidates.new, this.cfg.newTokens), await pick(candidates.established, this.cfg.establishedTokens)];
    this.tokens.setAuto([...fresh, ...established]);
    this.listAt = Date.now() + this.cfg.listingSeconds * 1000;
    log(`Auto-tracking ${fresh.length} new, ${established.length} established and ${this.market.majors.length} major tokens`);
  }

  /** The checks a token has to pass before a caller may open a round for it. */
  async check(mint: string): Promise<Check> {
    if (this.tracked.has(mint)) return this.market.check(mint);
    if (this.tracked.size >= this.cfg.maxTracked) return { ok: false, reason: "Rounds are full right now. Try again later, or pick a listed token." };
    return this.market.check(mint);
  }

  /**
   * A transaction that opens a round and places its first call. The caller pays the round's rent. Signed here only
   * after the token passes the checks; the caller adds their signature and sends it.
   */
  async openRound(o: OpenRequest): Promise<{ transaction: string; lastValidBlockHeight: number } | { error: string }> {
    const verdict = await this.check(o.mint.toBase58());
    if (!verdict.ok) return { error: verdict.reason };
    const allowed = EXPIRIES[verdict.token.category];
    if (!allowed.includes(o.duration)) return { error: `Pick one of this token's expiries: ${allowed.map(durationLabel).join(", ")}.` };
    const { chain } = this;
    const [market] = await chain.markets([pda.market(o.mint, o.duration)]);
    if (market?.openRound) return { error: "Someone just opened this round. Refresh to join it." };
    const id = market?.nextRoundId.toNumber() ?? 0;
    const me = chain.signer.publicKey;
    return chain.coSign(o.user,
      await chain.ix.createRound(me, o.mint, verdict.token.category, o.duration, id, o.user),
      await chain.ix.placeCall(o.user, pda.round(o.mint, o.duration, id), o.side, o.stake, o.risk, o.holds ? (await chain.config()).wigMint : null));
  }

  async createRounds() {
    const wanted = [...this.tracked].flatMap((m) => this.expiries(m).map((d) => ({ mint: new PublicKey(m), duration: d })));
    for (let i = 0; i < wanted.length; i += 100) {
      const batch = wanted.slice(i, i + 100);
      const markets = await this.chain.markets(batch.map((w) => pda.market(w.mint, w.duration)));
      await this.each([...batch.entries()], async ([j, w]) => {
        const market = markets[j];
        if (market?.openRound) return;
        const id = market?.nextRoundId.toNumber() ?? 0;
        await this.attempt(`open ${w.mint.toBase58().slice(0, 6)} ${durationLabel(w.duration)} #${id}`, async () =>
          this.chain.send(await this.chain.ix.createRound(this.chain.signer.publicKey, w.mint, this.category(w.mint.toBase58()), w.duration, id)));
      });
    }
  }

  async runEpochs() {
    const { chain } = this;
    const me = chain.signer.publicKey;
    const now = await chain.now();
    let current = (await chain.boostVault()).currentEpoch.toNumber();
    const [epoch] = await chain.epochs([current]);
    if (epoch && now >= epoch.endTs.toNumber()) {
      if (await this.attempt(`close epoch ${current}`, async () => chain.send(await chain.ix.closeEpoch(me, current))))
        current += 1;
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
      const { agreed, solUsd } = await this.market.prices([this.cfg.wigPriceMint]);
      const usd = agreed.get(this.cfg.wigPriceMint);
      if (!usd) return log("$WIG price skipped: sources missing or disagree");
      sol = usd / solUsd;
    }
    const price = BigInt(Math.round(sol * 1e9 * WIG_PRICE_SCALE));
    if (price === 0n) return;
    const old = BigInt((await this.chain.config()).wigPrice.toString());
    const moved = old === 0n ? 1 : Math.abs(Number(price - old)) / Number(old);
    if (moved < 0.01) return;
    await this.attempt(`post $WIG price ${sol} SOL`, async () =>
      this.chain.send(await this.chain.ix.setWigPrice(this.chain.signer.publicKey, price)));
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
    const { sampleSeconds } = this.cfg;
    return Promise.all([
      this.every(sampleSeconds, "sample", () => this.sample()),
      this.every(this.cfg.fallingSeconds, "falling", () => this.sampleFalling()),
      this.every(Math.min(30, 3 * sampleSeconds), "release", () => this.releaseCapacity()),
      this.every(sampleSeconds, "rounds", () => this.advanceRounds()),
      this.every(60, "listing", () => this.refreshListing()),
      this.every(sampleSeconds, "create", () => this.createRounds()),
      this.every(Math.min(60, this.cfg.snapshotSeconds / 4), "holdings", () => this.trackHoldings()),
      this.every(30, "epochs", () => this.runEpochs()),
      this.every(60, "wig price", () => this.postWigPrice()),
      this.every(300, "clean up", () => this.cleanUp()),
    ]);
  }
}
