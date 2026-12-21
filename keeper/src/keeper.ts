import { PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { DAY, DURATION_LABELS, pda, refundDelay, WIG_PRICE_SCALE } from "@wig/client";
import type { Chain, RoundRow } from "./chain";
import type { config as Config } from "./config";
import type { ReadPrices } from "./feed";
import { changes, type HoldingStore, minimums } from "./holdings";
import { topTraded, usdPrices, WSOL } from "./jupiter";
import { nextAction, needsSamples } from "./lifecycle";
import { eligible } from "./listing";
import { type SampleStore, toOnChain, twap } from "./twap";

const log = (msg: string) => console.log(`${new Date().toISOString()} ${msg}`);
const message = (e: unknown) => (e instanceof Error ? e.message.split("\n")[0] : String(e));

/** Each public method is one job. A failure is logged and retried on the next pass. */
export class Keeper {
  /** Mints approved by the last listing pass. */
  private listed: string[] = [];
  private live: RoundRow[] = [];
  private warned = new Set<string>();
  /** When to take the next $WIG snapshot. */
  private snapshotAt: number | null = null;

  constructor(
    private chain: Chain,
    private store: SampleStore,
    private holdings: HoldingStore,
    private readPrices: ReadPrices,
    private cfg: typeof Config,
    /** Fixed mints instead of the listing filter, for local end-to-end runs. */
    private fixedMints: string[] | null = null,
  ) {}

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
    `${r.account.mint.toBase58().slice(0, 6)} ${DURATION_LABELS[r.account.duration.toNumber()]} #${r.account.id}`;

  async sample() {
    const now = await this.chain.now();
    const mints = [
      ...new Set(
        this.live
          .filter((r) => needsSamples(r.account, now, this.cfg.twapWindow, this.cfg.sampleSeconds))
          .map((r) => r.account.mint.toBase58()),
      ),
    ];
    if (!mints.length) return;
    const { agreed, rejected } = await this.readPrices(mints);
    for (const [mint, price] of agreed) this.store.add(mint, now, price);
    for (const r of rejected) log(`Sample dropped for ${r.mint.slice(0, 6)}: ${`Jupiter ${r.price ?? "none"} vs pool ${r.reference ?? "none"}`}`);
  }

  private price(r: RoundRow, at: number): bigint | null {
    const { twapWindow, sampleSeconds } = this.cfg;
    const samples = this.store.range(r.account.mint.toBase58(), at - twapWindow, at);
    const value = twap(samples, at, twapWindow, sampleSeconds);
    if (value === null || toOnChain(value) === 0n) {
      const id = `${r.key}:${at}`;
      if (!this.warned.has(id)) {
        log(`No reliable TWAP for ${this.name(r)} (${samples.length} samples). It can be refunded ${refundDelay(r.account.duration.toNumber()) / 3600}h after the deadline.`);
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
    for (const r of this.live) await this.advance(r, now);
  }

  /**
   * Ends a round's calling phase and opens the next round in the same transaction, so a listed token always
   * has a round taking calls. If that fails, the round is still locked or cancelled on its own, and
   * createRounds opens the next one.
   */
  private async roll(what: string, r: RoundRow, end: TransactionInstruction) {
    const { chain } = this;
    const [mint, duration, id] = [r.account.mint, r.account.duration.toNumber(), r.account.id.toNumber() + 1];
    if (this.listed.includes(mint.toBase58()) && this.cfg.durations.includes(duration)) {
      const open = await chain.ix.createRound(chain.signer.publicKey, mint, duration, id);
      if (await this.attempt(`${what}, open #${id}`, () => chain.send(end, open))) return;
    }
    await this.attempt(what, () => chain.send(end));
  }

  private async advance(r: RoundRow, now: number) {
    const { chain } = this;
    const me = chain.signer.publicKey;
    const ref = { key: r.key, mint: r.account.mint, duration: r.account.duration.toNumber() };
    const rolls = "open" in r.account.status;
    switch (nextAction(r.account, now, this.cfg.retentionDays * DAY)) {
      case "cancel":
        if (rolls) await this.roll(`cancel ${this.name(r)}`, r, await chain.ix.cancelRound(me, ref));
        else await this.attempt(`cancel ${this.name(r)}`, async () => chain.send(await chain.ix.cancelRound(me, ref)));
        break;
      case "lock": {
        const price = this.price(r, r.account.lockTs.toNumber());
        if (price !== null)
          await this.roll(`lock ${this.name(r)} at ${price}`, r, await chain.ix.lockRound(me, ref, price));
        break;
      }
      case "settle": {
        const price = this.price(r, r.account.endTs.toNumber());
        if (price !== null)
          await this.attempt(`settle ${this.name(r)} at ${price} (start ${r.account.startPrice})`, async () => {
            const epoch = (await chain.boostVault()).currentEpoch.toNumber();
            await chain.send(await chain.ix.settleRound(me, r.key, epoch, price));
          });
        break;
      }
      case "close":
        await this.attempt(`close ${this.name(r)}`, async () =>
          chain.send(await chain.ix.closeRound(me, r.key, r.account.rentPayer)));
    }
  }

  /** Frees boost capacity held by positions in finished rounds, so users don't have to claim first. */
  async releaseCapacity() {
    const reserving = await this.chain.reservingPositions();
    if (!reserving.length) return;
    const finished = await this.chain.finished([...new Set(reserving.map((p) => p.round.toBase58()))]);
    const due = reserving.filter((p) => finished.has(p.round.toBase58()));
    const me = this.chain.signer.publicKey;
    for (let i = 0; i < due.length; i += 5) {
      const batch = due.slice(i, i + 5);
      await this.attempt(`release capacity of ${batch.length} positions`, async () =>
        this.chain.send(...(await Promise.all(batch.map((p) => this.chain.ix.releaseCapacity(me, p.round, p.user))))));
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
      for (const r of await this.chain.rounds(status)) await this.advance(r, now);
    }
    this.store.prune(now - 2 * DAY);
  }

  async refreshListing() {
    if (this.fixedMints) {
      this.listed = this.fixedMints;
      return;
    }
    const [tokens, sol] = await Promise.all([topTraded(), usdPrices([WSOL])]);
    const candidates = eligible(tokens, sol.get(WSOL)!, Date.now() / 1000, this.cfg).slice(0, 49).map((t) => t.id);
    // Only list what passes the price check, or its rounds could never settle.
    const { agreed } = await this.readPrices(candidates);
    this.listed = candidates.filter((m) => agreed.has(m)).slice(0, this.cfg.maxTokens);
    log(`Listed ${this.listed.length} tokens`);
  }

  async createRounds() {
    const wanted = this.listed.flatMap((m) => this.cfg.durations.map((d) => ({ mint: new PublicKey(m), duration: d })));
    for (let i = 0; i < wanted.length; i += 100) {
      const batch = wanted.slice(i, i + 100);
      const markets = await this.chain.markets(batch.map((w) => pda.market(w.mint, w.duration)));
      for (const [j, w] of batch.entries()) {
        const market = markets[j];
        if (market?.openRound) continue;
        const id = market?.nextRoundId.toNumber() ?? 0;
        await this.attempt(`open ${w.mint.toBase58().slice(0, 6)} ${DURATION_LABELS[w.duration]} #${id}`, async () =>
          this.chain.send(await this.chain.ix.createRound(this.chain.signer.publicKey, w.mint, w.duration, id)));
      }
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
      const { agreed, solUsd } = await this.readPrices([this.cfg.wigPriceMint]);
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
      this.every(sampleSeconds, "rounds", () => this.advanceRounds()),
      this.every(60, "listing", () => this.refreshListing()),
      this.every(sampleSeconds, "create", () => this.createRounds()),
      this.every(Math.min(30, 3 * sampleSeconds), "release", () => this.releaseCapacity()),
      this.every(Math.min(60, this.cfg.snapshotSeconds / 4), "holdings", () => this.trackHoldings()),
      this.every(30, "epochs", () => this.runEpochs()),
      this.every(60, "wig price", () => this.postWigPrice()),
      this.every(300, "clean up", () => this.cleanUp()),
    ]);
  }
}
