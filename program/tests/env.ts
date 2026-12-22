import { readFileSync } from "node:fs";
import * as anchor from "@coral-xyz/anchor";
import { AccountLayout, createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, MintLayout, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Keypair, PublicKey, Transaction, type Connection, type TransactionInstruction } from "@solana/web3.js";
import { address, getTransactionDecoder, lamports as toLamports } from "@solana/kit";
import { FailedTransactionMetadata, LiteSVM } from "litesvm";
import { expect } from "vitest";
import { getProgram, instructions, LAMPORTS, pda, PROGRAM_ID, wigAta, type Category, type SideName, type Wig } from "@wig/client";

const addr = (k: PublicKey) => address(k.toBase58());
const LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
export const sol = (n: number) => BigInt(Math.round(n * LAMPORTS));
export const wig = (whole: number) => BigInt(Math.round(whole * 1e6));
export const HOUR = 3600;
export const DAY = 86400;

/** A kind of token that gets this expiry. */
const kindFor = (duration: number): Category => (duration > DAY ? "majors" : duration > 4 * HOUR ? "established" : "new");

/** A fresh chain with the program deployed and configured, and a clock the test controls. */
export class Env {
  svm = new LiteSVM();
  program = getProgram(null as unknown as Connection);
  ix = instructions(this.program);
  admin = this.wallet();
  keeper = this.wallet();
  wigMint = Keypair.generate().publicKey;
  mint = Keypair.generate().publicKey;

  static async create({ init = true } = {}) {
    const e = new Env();
    e.setTime(1_800_000_000);
    e.deploy();
    e.setAccount(e.wigMint, TOKEN_PROGRAM_ID, e.encodeMint());
    if (init) {
      await e.send(e.admin, e.ix.initConfig(e.admin.publicKey, e.keeper.publicKey, e.wigMint));
      // 1 WIG = 1000 lamports, so 1M WIG = 1 SOL
      await e.send(e.admin, e.ix.initBoost(e.admin.publicKey, e.wigMint, TOKEN_PROGRAM_ID));
      await e.send(e.keeper, e.ix.setWigPrice(e.keeper.publicKey, 1_000_000_000n));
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
  private setAccount(key: PublicKey, owner: PublicKey, data: Uint8Array, executable = false) {
    this.svm.setAccount({
      address: addr(key), data: new Uint8Array(data), executable, lamports: toLamports(this.rent(data.length)),
      programAddress: addr(owner), space: BigInt(data.length),
    });
  }

  private read(key: PublicKey) {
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

  async fails(error: string | RegExp, signer: Keypair, ...ixs: Promise<TransactionInstruction>[]) {
    await expect(this.send(signer, ...ixs)).rejects.toThrow(error);
  }

  private decode<T>(name: string, key: PublicKey): T {
    const acc = this.read(key);
    if (!acc) throw new Error(`${name} ${key} does not exist`);
    return this.program.coder.accounts.decode(name, Buffer.from(acc.data));
  }
  round = (k: PublicKey) => this.decode<anchor.IdlAccounts<Wig>["round"]>("round", k);
  position = (r: PublicKey, u: Keypair) =>
    this.decode<anchor.IdlAccounts<Wig>["position"]>("position", pda.position(r, u.publicKey));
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

  /** Cuts the config down to what an earlier version of the program stored: 22 spare bytes at the end, and nothing after. */
  ageConfig() {
    const a = this.read(pda.config())!;
    const data = new Uint8Array(a.data.slice(0, a.data.length - 39));
    data.fill(0, data.length - 22);
    this.setAccount(pda.config(), PROGRAM_ID, data);
  }

  /** Cuts a round down to what an earlier version of the program stored: no caps, and 8 bytes shorter. */
  age(round: PublicKey) {
    const a = this.read(round)!;
    const data = new Uint8Array(a.data.slice(0, a.data.length - 8));
    data.fill(0, 201, 213);
    this.svm.setAccount({ ...a, address: addr(round), data, space: BigInt(data.length) });
  }

  // ---- round shortcuts ----
  async createRound(duration = HOUR, id = 0, mint = this.mint, category = kindFor(duration)) {
    await this.send(this.keeper, this.ix.createRound(this.keeper.publicKey, mint, category, duration, id));
    return pda.round(mint, duration, id);
  }
  call(user: Keypair, round: PublicKey, side: SideName, stake: bigint, risk: number) {
    return this.send(user, this.ix.placeCall(user.publicKey, round, side, stake, risk, this.exists(pda.holding(user.publicKey)) ? this.wigMint : null));
  }
  ref(key: PublicKey) {
    const r = this.round(key);
    return { key, mint: r.mint, duration: r.duration.toNumber() };
  }
  async lock(round: PublicKey, price = 1_000_000n) {
    this.setTime(Math.max(this.now(), this.round(round).lockTs.toNumber()));
    await this.send(this.keeper, this.ix.lockRound(this.keeper.publicKey, this.ref(round), price));
  }
  async settle(round: PublicKey, price: bigint) {
    this.setTime(Math.max(this.now(), this.round(round).endTs.toNumber()));
    const id = this.boostVault().currentEpoch.toNumber();
    await this.send(this.keeper, this.ix.settleRound(this.keeper.publicKey, round, id, price));
  }
  cancel(round: PublicKey, signer = this.keeper) {
    return this.send(signer, this.ix.cancelRound(signer.publicKey, this.ref(round)));
  }
  /** Claims and returns what the wallet received, before the network fee. */
  async claim(user: Keypair, round: PublicKey): Promise<bigint> {
    const before = this.balance(user.publicKey);
    await this.send(user, this.ix.claim(user.publicKey, round, this.exists(pda.holding(user.publicKey))));
    return this.balance(user.publicKey) - before + FEE;
  }
  async claimBoost(user: Keypair, round: PublicKey, epoch: number): Promise<bigint> {
    // Read the position, because the first claim of an epoch also pays rent for the tally account.
    await this.send(user, Promise.resolve(createAssociatedTokenAccountIdempotentInstruction(
      user.publicKey, wigAta(this.wigMint, user.publicKey, TOKEN_PROGRAM_ID), user.publicKey, this.wigMint)),
      this.ix.claimBoost(user.publicKey, round, epoch, this.wigMint, TOKEN_PROGRAM_ID));
    return BigInt(this.position(round, user).boostPaid.toString());
  }
  /** Puts whole $WIG in the boost pot. */
  async depositBoost(whole: number) {
    const from = this.setWig(this.admin.publicKey, whole);
    await this.send(this.admin, Promise.resolve(createTransferInstruction(from, pda.boostWig(), this.admin.publicKey, wig(whole))));
  }
  async closeAndFund(id: number) {
    this.setTime(Math.max(this.now(), this.epoch(id).endTs.toNumber()));
    await this.send(this.keeper, this.ix.closeEpoch(this.keeper.publicKey, id));
    await this.send(this.keeper, this.ix.fundEpoch(this.keeper.publicKey, id));
  }
}

const FEE = 5000n;
