import { readFileSync } from "node:fs";
import * as anchor from "@coral-xyz/anchor";
import { AccountLayout, createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, MintLayout, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Ed25519Program, Keypair, PublicKey, Transaction, type Connection, type TransactionInstruction } from "@solana/web3.js";
import { address, getTransactionDecoder, lamports as toLamports } from "@solana/kit";
import { FailedTransactionMetadata, LiteSVM } from "litesvm";
import { expect } from "vitest";
import { encodeQuote, getProgram, instructions, LAMPORTS, pda, PROGRAM_ID, quoteInstruction, wigAta, type Outcome, type Quote, type Wig } from "@wig/client";

const addr = (k: PublicKey) => address(k.toBase58());
const LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
export const sol = (n: number) => BigInt(Math.round(n * LAMPORTS));
export const wig = (whole: number) => BigInt(Math.round(whole * 1e6));
export const HOUR = 3600;
export const DAY = 86400;

/** A fresh chain with the program deployed and configured, a vault holding 100 SOL, and a clock the test controls. */
export class Env {
  svm = new LiteSVM();
  program = getProgram(null as unknown as Connection);
  ix = instructions(this.program);
  admin = this.wallet(10_000);
  keeper = this.wallet();
  wigMint = Keypair.generate().publicKey;
  mint = Keypair.generate().publicKey;

  static async create({ init = true, vault = 100 } = {}) {
    const e = new Env();
    e.setTime(1_800_000_000);
    e.deploy();
    e.setAccount(e.wigMint, TOKEN_PROGRAM_ID, e.encodeMint());
    if (init) {
      await e.send(e.admin, e.ix.initConfig(e.admin.publicKey, e.keeper.publicKey, e.wigMint));
      // 1 WIG = 1000 lamports, so 1M WIG = 1 SOL
      await e.send(e.admin, e.ix.initBoost(e.admin.publicKey, e.wigMint, TOKEN_PROGRAM_ID));
      await e.send(e.keeper, e.ix.setWigPrice(e.keeper.publicKey, 1_000_000_000n));
      await e.send(e.admin, e.ix.initHouse(e.admin.publicKey));
      if (vault) await e.send(e.admin, e.ix.deposit(e.admin.publicKey, sol(vault)));
    }
    return e;
  }

  /** Installed the way a real upgradeable deploy looks, because init_config checks the upgrade authority. */
  private deploy() {
    const elf = readFileSync(new URL("../target/deploy/wig.so", import.meta.url));
    const header = Buffer.alloc(45);
    header.writeUInt32LE(3, 0);
    header.writeUInt8(1, 12);
    this.admin.publicKey.toBuffer().copy(header, 13);
    this.setAccount(pda.programData(), LOADER, Buffer.concat([header, elf]));
    const program = Buffer.alloc(36);
    program.writeUInt32LE(2, 0);
    pda.programData().toBuffer().copy(program, 4);
    this.setAccount(PROGRAM_ID, LOADER, program, true);
  }

  private encodeMint() {
    const data = Buffer.alloc(MintLayout.span);
    MintLayout.encode({
      mintAuthorityOption: 0, mintAuthority: PublicKey.default, supply: 10n ** 15n, decimals: 6,
      isInitialized: true, freezeAuthorityOption: 0, freezeAuthority: PublicKey.default,
    }, data);
    return data;
  }

  /** A mint that isn't $WIG. */
  fakeMint() {
    const key = Keypair.generate().publicKey;
    this.setAccount(key, TOKEN_PROGRAM_ID, this.encodeMint());
    return key;
  }

  private rent = (space: number) => this.svm.minimumBalanceForRentExemption(BigInt(space));

  /** Writes an account directly, holding exactly its rent. */
  setAccount(key: PublicKey, owner: PublicKey, data: Uint8Array, executable = false, extra = 0n) {
    this.svm.setAccount({
      address: addr(key), data: new Uint8Array(data), executable, lamports: toLamports(this.rent(data.length) + extra),
      programAddress: addr(owner), space: BigInt(data.length),
    });
  }

  read(key: PublicKey) {
    const a = this.svm.getAccount(addr(key));
    return a.exists && a.lamports > 0n ? a : null;
  }

  wallet(balance = 100): Keypair {
    const k = Keypair.generate();
    this.svm.airdrop(addr(k.publicKey), toLamports(sol(balance)));
    return k;
  }

  /** Sets a wallet's $WIG balance in whole tokens. */
  setWig(user: PublicKey, whole: number, mint = this.wigMint): PublicKey {
    const data = Buffer.alloc(AccountLayout.span);
    AccountLayout.encode({
      mint, owner: user, amount: wig(whole), delegateOption: 0, delegate: PublicKey.default,
      state: 1, isNativeOption: 0, isNative: 0n, delegatedAmount: 0n, closeAuthorityOption: 0,
      closeAuthority: PublicKey.default,
    }, data);
    const key = wigAta(mint, user, TOKEN_PROGRAM_ID);
    this.setAccount(key, TOKEN_PROGRAM_ID, data);
    return key;
  }

  /** Posts a wallet's 24h minimum, like the keeper does, and gives it that much $WIG. */
  async hold(user: Keypair, whole: number) {
    this.setWig(user.publicKey, whole);
    await this.send(this.keeper, this.ix.setHolding(this.keeper.publicKey, user.publicKey, wig(whole)));
  }
  wig = (u: Keypair) => wigAta(this.wigMint, u.publicKey, TOKEN_PROGRAM_ID);
  /** Lamports of a wallet's $WIG value reserved by its calls. */
  capacity = (u: Keypair) => BigInt(this.holding(u).capacityUsed.toString());
  holding = (u: Keypair) => this.decode<anchor.IdlAccounts<Wig>["holding"]>("holding", pda.holding(u.publicKey));
  wigBalance = (k: PublicKey) => AccountLayout.decode(this.read(k)!.data).amount;

  now = () => Number(this.svm.getClock().unixTimestamp);
  setTime(ts: number) {
    const c = this.svm.getClock();
    c.unixTimestamp = BigInt(ts);
    this.svm.setClock(c);
  }
  advance = (s: number) => this.setTime(this.now() + s);
  balance = (k: PublicKey): bigint => this.svm.getBalance(addr(k)) ?? 0n;

  send(signer: Keypair, ...ixs: (TransactionInstruction | Promise<TransactionInstruction>)[]) {
    return this.sendAs([signer], ...ixs);
  }
  /** The first signer pays the network fee. */
  async sendAs(signers: Keypair[], ...ixs: (TransactionInstruction | Promise<TransactionInstruction>)[]) {
    this.svm.expireBlockhash();
    const tx = new Transaction().add(...(await Promise.all(ixs)));
    tx.recentBlockhash = this.svm.latestBlockhash();
    tx.feePayer = signers[0].publicKey;
    tx.sign(...signers);
    const res = this.svm.sendTransaction(getTransactionDecoder().decode(tx.serialize()));
    if (res instanceof FailedTransactionMetadata) {
      throw new Error(`${res.err()}\n${res.meta().logs().join("\n")}`);
    }
    return res;
  }

  async fails(error: string | RegExp, signer: Keypair, ...ixs: (TransactionInstruction | Promise<TransactionInstruction>)[]) {
    await expect(this.send(signer, ...ixs)).rejects.toThrow(error);
  }

  private decode<T>(name: string, key: PublicKey): T {
    const acc = this.read(key);
    if (!acc) throw new Error(`${name} ${key} does not exist`);
    return this.program.coder.accounts.decode(name, Buffer.from(acc.data));
  }
  call = (k: PublicKey) => this.decode<anchor.IdlAccounts<Wig>["call"]>("call", k);
  house = () => this.decode<anchor.IdlAccounts<Wig>["house"]>("house", pda.house());
  exposure = (mint = this.mint) => this.decode<anchor.IdlAccounts<Wig>["exposure"]>("exposure", pda.exposure(mint));
  epoch = (id: number) =>
    this.decode<anchor.IdlAccounts<Wig>["boostEpoch"]>("boostEpoch", pda.epoch(id));
  config = () => this.decode<anchor.IdlAccounts<Wig>["config"]>("config", pda.config());
  boostVault = () =>
    this.decode<anchor.IdlAccounts<Wig>["boostVault"]>("boostVault", pda.boostVault());
  exists = (k: PublicKey) => this.read(k) !== null;
  /** Lamports above rent. */
  spare(k: PublicKey) {
    const a = this.read(k)!;
    return a.lamports - this.rent(a.data.length);
  }

  /** The vault's capital: its balance less rent and open stakes. */
  capital = () => this.spare(pda.house()) - BigInt(this.house().openStake.toString());
  /** Changes some of the vault's limits. Plain numbers are fine for the 64-bit ones. */
  setHouse(p: Partial<Record<keyof anchor.IdlAccounts<Wig>["house"]["params"], unknown>>) {
    const params = { ...this.house().params } as Record<string, unknown>;
    for (const [k, v] of Object.entries(p)) params[k] = params[k] instanceof anchor.BN && typeof v !== "object" ? new anchor.BN(String(v)) : v;
    return this.send(this.admin, this.ix.updateHouse(this.admin.publicKey, params as anchor.IdlAccounts<Wig>["house"]["params"]));
  }

  // ---- call shortcuts ----
  private nonces = 0n;
  /** A quote for 0.5 SOL at 50% risk, Up 1.5x within an hour at 3x (pays 0.75 SOL), good for 15 seconds. */
  quote(user: Keypair, q: Partial<Quote> = {}): Quote {
    return {
      user: user.publicKey, mint: this.mint, side: "up", entryPrice: 1_000_000n, targetPrice: 1_500_000n, duration: HOUR,
      stake: sol(0.5), risk: 50, multiplierBps: 30_000, chanceBps: 3_000, maxPayout: sol(1_000),
      expiresTs: this.now() + 15, nonce: ++this.nonces, ...q,
    };
  }
  /** The keeper's signature over a quote, as the instruction that must come before placing it. */
  signed(q: Quote, signer = this.keeper, message = encodeQuote(q)) {
    const signature = Ed25519Program.createInstructionWithPrivateKey({ privateKey: signer.secretKey, message }).data.subarray(48, 112);
    return quoteInstruction(signer.publicKey, message, signature);
  }
  /** Places a call on a signed quote and returns its account. */
  async place(user: Keypair, q: Partial<Quote> = {}) {
    const quote = this.quote(user, q);
    await this.send(user, this.signed(quote), this.ix.placeCall(quote, this.exists(pda.holding(user.publicKey)) ? this.wigMint : null));
    return pda.call(user.publicKey, quote.nonce);
  }
  /** Settles as the keeper and returns what the caller received. */
  async settle(call: PublicKey, outcome: Outcome): Promise<bigint> {
    const c = this.call(call);
    const before = this.balance(c.user);
    const epoch = this.boostVault().currentEpoch.toNumber();
    await this.send(this.keeper, this.ix.settleCall(this.keeper.publicKey, { key: call, user: c.user, mint: c.mint }, epoch, outcome, !c.capacityReleased));
    return this.balance(c.user) - before;
  }
  /** A hit at the earliest moment it can count: 15 minutes after the call. */
  async hit(call: PublicKey) {
    const at = this.call(call).placedTs.toNumber() + 15 * 60;
    this.setTime(Math.max(this.now(), at));
    return this.settle(call, { hit: { hitTs: at } });
  }
  async miss(call: PublicKey) {
    this.setTime(Math.max(this.now(), this.call(call).deadlineTs.toNumber()));
    return this.settle(call, { miss: {} });
  }
  async claimBoost(user: Keypair, call: PublicKey, epoch: number): Promise<bigint> {
    // Read the call, because the first claim of an epoch also pays rent for the tally account.
    await this.send(user, Promise.resolve(createAssociatedTokenAccountIdempotentInstruction(
      user.publicKey, wigAta(this.wigMint, user.publicKey, TOKEN_PROGRAM_ID), user.publicKey, this.wigMint)),
      this.ix.claimBoost(user.publicKey, call, epoch, this.wigMint, TOKEN_PROGRAM_ID));
    return BigInt(this.call(call).boostPaid.toString());
  }
  /** Puts whole $WIG in the boost pot, the way the admin does. */
  async depositBoost(whole: number) {
    this.setWig(this.admin.publicKey, whole);
    await this.send(this.admin, this.ix.fundBoost(this.admin.publicKey, wig(whole), this.wigMint, TOKEN_PROGRAM_ID));
  }
  /** Sets how much of the pot funded epochs have promised to winners, in raw $WIG. */
  setReserved(raw: bigint) {
    const key = pda.boostVault();
    const data = this.program.coder.accounts.encode("boostVault", { ...this.boostVault(), reserved: new anchor.BN(raw.toString()) });
    return data.then((d) => this.setAccount(key, PROGRAM_ID, d));
  }
  async closeAndFund(id: number) {
    this.setTime(Math.max(this.now(), this.epoch(id).endTs.toNumber()));
    await this.send(this.keeper, this.ix.closeEpoch(this.keeper.publicKey, id));
    await this.send(this.keeper, this.ix.fundEpoch(this.keeper.publicKey, id));
  }
}

const FEE = 5000n;
