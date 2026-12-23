import * as anchor from "@coral-xyz/anchor";
import { Buffer } from "buffer";
import { Ed25519Program, PublicKey, SystemProgram, SYSVAR_INSTRUCTIONS_PUBKEY, type AccountInfo, type Connection, type TransactionInstruction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import idl from "./idl.json" with { type: "json" };
import type { Wig } from "./idl-types";

const { BN } = anchor;
export type { Wig };
export { idl };

export const PROGRAM_ID = new PublicKey(idl.address);
export const LAMPORTS = 1_000_000_000;
/** Call prices are USD scaled by 1e12. */
export const PRICE_SCALE = 1e12;
/** Config.wigPrice is lamports per whole $WIG scaled by 1e6. */
export const WIG_PRICE_SCALE = 1e6;
/** Multipliers are in basis points of 1x. */
export const MULTIPLIER_ONE = 10_000;
export const HOUR = 3600;
export const DAY = 86400;
/** Deadlines a call can have, in hours. The program holds calls to them. */
export const DEADLINE_HOURS = [1, 2, 4, 6, 12, 24] as const;
export const durationLabel = (s: number): string =>
  s > DAY ? `${s / DAY}d` : s >= HOUR ? `${s / HOUR}h` : s >= 60 ? `${s / 60}m` : `${s}s`;
const BPF_LOADER_UPGRADEABLE = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");

export type SideName = "up" | "down";
export type CallStatusName = "open" | "hit" | "miss" | "refunded" | "void";
export type WigProgram = anchor.Program<Wig>;
export type CallAccount = anchor.IdlAccounts<Wig>["call"];
export type HouseAccount = anchor.IdlAccounts<Wig>["house"];
export type HouseParams = HouseAccount["params"];
export type ExposureAccount = anchor.IdlAccounts<Wig>["exposure"];
export type ConfigAccount = anchor.IdlAccounts<Wig>["config"];
export type EpochAccount = anchor.IdlAccounts<Wig>["boostEpoch"];
export type HoldingAccount = anchor.IdlAccounts<Wig>["holding"];
export type BoostClaimAccount = anchor.IdlAccounts<Wig>["boostClaim"];
export type BoostVaultAccount = anchor.IdlAccounts<Wig>["boostVault"];

/** Anchor encodes enums as `{ variant: {} }`. */
export const variant = <T extends string>(e: object): T => Object.keys(e)[0] as T;

const i64 = (v: number | bigint) => new BN(v.toString()).toTwos(64).toArrayLike(Buffer, "le", 8);
const u64 = (v: number | bigint | anchor.BN) => new BN(v.toString()).toArrayLike(Buffer, "le", 8);
const find = (...seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];

export const pda = {
  config: () => find(Buffer.from("config")),
  /** The vault: takes the other side of every call. */
  house: () => find(Buffer.from("house")),
  exposure: (mint: PublicKey) => find(Buffer.from("exposure"), mint.toBuffer()),
  call: (user: PublicKey, nonce: bigint | number | anchor.BN) => find(Buffer.from("call"), user.toBuffer(), u64(nonce)),
  boostVault: () => find(Buffer.from("boost_vault")),
  epoch: (id: number | bigint | anchor.BN) => find(Buffer.from("epoch"), u64(id)),
  /** What a wallet's $WIG counts for: its 24h minimum balance. */
  holding: (user: PublicKey) => find(Buffer.from("holding"), user.toBuffer()),
  /** Token account holding the boost pot. Deposit $WIG here. */
  boostWig: () => find(Buffer.from("boost_wig")),
  boostClaim: (epoch: number | bigint | anchor.BN, user: PublicKey) =>
    find(Buffer.from("boost_claim"), u64(epoch), user.toBuffer()),
  programData: () => PublicKey.findProgramAddressSync([PROGRAM_ID.toBuffer()], BPF_LOADER_UPGRADEABLE)[0],
};

export function getProgram(connection: Connection): WigProgram {
  return new anchor.Program(idl as unknown as Wig, { connection } as anchor.Provider);
}

export function wigAta(mint: PublicKey, user: PublicKey, tokenProgram: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [user.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()],
    ASSOCIATED_TOKEN_PROGRAM_ID,
  )[0];
}

/** Raw balance of a token account. Browsers need this package's Buffer for 64-bit reads. */
export const tokenAmount = (data: Uint8Array): bigint => new DataView(data.buffer, data.byteOffset).getBigUint64(64, true);

/** The user's $WIG account and raw balance, or null if they have none. */
export async function findWigAccount(connection: Connection, mint: PublicKey, user: PublicKey) {
  const programs = [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID];
  const keys = programs.map((p) => wigAta(mint, user, p));
  const infos: (AccountInfo<Buffer> | null)[] = await connection.getMultipleAccountsInfo(keys);
  const i = infos.findIndex((a) => a !== null && a.data.length >= 72);
  return i < 0 ? null : { address: keys[i], tokenProgram: programs[i], amount: tokenAmount(infos[i]!.data) };
}

/**
 * Waits until a sent transaction is confirmed, by polling. Connection.confirmTransaction isn't used because its
 * background status check throws outside the caller's reach when the RPC rate-limits it, which ends a Node process.
 */
export async function confirm(connection: Connection, signature: string, lastValidBlockHeight: number): Promise<void> {
  const landed = async () => {
    const status = (await connection.getSignatureStatuses([signature])).value[0];
    if (status?.err) throw new TransactionFailed(`${signature} failed: ${JSON.stringify(status.err)}`);
    return status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized";
  };
  const giveUp = Date.now() + 120_000;
  for (let i = 1; Date.now() < giveUp; i++) {
    try {
      if (await landed()) return;
      // Its blockhash lapsed, so it can't land any more. Look once more in case it just did.
      if (i % 5 === 0 && (await connection.getBlockHeight("confirmed")) > lastValidBlockHeight) {
        if (await landed()) return;
        throw new TransactionFailed(`${signature} expired: block height exceeded`);
      }
    } catch (e) {
      // A failed status request says nothing about the transaction.
      if (e instanceof TransactionFailed) throw e;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Couldn't confirm ${signature} in time. It may still have gone through.`);
}
class TransactionFailed extends Error {}

/** Wallets with at least `minBps` of all $WIG get `multiplierPct` / 100 times the boost weight. */
export type BoostTier = { minBps: number; multiplierPct: number };

/** The keeper's offer for one call. Prices are USD scaled by PRICE_SCALE; amounts are lamports. */
export type Quote = {
  user: PublicKey;
  mint: PublicKey;
  side: SideName;
  entryPrice: bigint;
  targetPrice: bigint;
  /** Seconds. */
  duration: number;
  stake: bigint;
  risk: number;
  multiplierBps: number;
  chanceBps: number;
  maxPayout: bigint;
  expiresTs: number;
  nonce: bigint;
};

/** Signed quotes start with this. Must match QUOTE_DOMAIN in the program. */
export const QUOTE_DOMAIN = Buffer.from("wig:quote:v1");
const QUOTE_SIZE = 124;

/** The bytes the keeper signs: the domain, then the quote in the program's layout. */
export function encodeQuote(q: Quote): Buffer {
  const b = Buffer.alloc(QUOTE_SIZE);
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  let o = 0;
  b.set(q.user.toBytes(), o); o += 32;
  b.set(q.mint.toBytes(), o); o += 32;
  v.setUint8(o, q.side === "up" ? 0 : 1); o += 1;
  v.setBigUint64(o, q.entryPrice, true); o += 8;
  v.setBigUint64(o, q.targetPrice, true); o += 8;
  v.setUint32(o, q.duration, true); o += 4;
  v.setBigUint64(o, q.stake, true); o += 8;
  v.setUint8(o, q.risk); o += 1;
  v.setUint32(o, q.multiplierBps, true); o += 4;
  v.setUint16(o, q.chanceBps, true); o += 2;
  v.setBigUint64(o, q.maxPayout, true); o += 8;
  v.setBigInt64(o, BigInt(q.expiresTs), true); o += 8;
  v.setBigUint64(o, q.nonce, true);
  return Buffer.concat([QUOTE_DOMAIN, b]);
}

export function decodeQuote(message: Uint8Array): Quote {
  const domain = message.subarray(0, QUOTE_DOMAIN.length);
  if (message.length !== QUOTE_DOMAIN.length + QUOTE_SIZE || !Buffer.from(domain).equals(QUOTE_DOMAIN)) throw new Error("Not a quote");
  const b = message.subarray(QUOTE_DOMAIN.length);
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  return {
    user: new PublicKey(b.subarray(0, 32)),
    mint: new PublicKey(b.subarray(32, 64)),
    side: v.getUint8(64) === 0 ? "up" : "down",
    entryPrice: v.getBigUint64(65, true),
    targetPrice: v.getBigUint64(73, true),
    duration: v.getUint32(81, true),
    stake: v.getBigUint64(85, true),
    risk: v.getUint8(93),
    multiplierBps: v.getUint32(94, true),
    chanceBps: v.getUint16(98, true),
    maxPayout: v.getBigUint64(100, true),
    expiresTs: Number(v.getBigInt64(108, true)),
    nonce: v.getBigUint64(116, true),
  };
}

/** The Ed25519 instruction that must come right before `placeCall`: the keeper's signature over the quote. */
export const quoteInstruction = (keeper: PublicKey, message: Uint8Array, signature: Uint8Array): TransactionInstruction =>
  Ed25519Program.createInstructionWithPublicKey({ publicKey: keeper.toBytes(), message, signature });

/** How the keeper found a call ended. `hitTs`: when the target was reached. */
export type Outcome = { hit: { hitTs: number } } | { miss: {} } | { refund: {} } | { void: {} };
const outcomeArg = (o: Outcome) => ("hit" in o ? { hit: { hitTs: new BN(o.hit.hitTs) } } : o);

/** What settling a call needs to know about it. */
export type CallRef = { key: PublicKey; user: PublicKey; mint: PublicKey };

const system = SystemProgram.programId;
const lamports = (v: bigint | number) => new BN(v.toString());

/** One builder per instruction, with every account filled in. */
export function instructions(program: WigProgram) {
  const m = program.methods;
  const config = pda.config();
  const house = pda.house();
  const boostVault = pda.boostVault();
  return {
    initConfig: (admin: PublicKey, keeper: PublicKey, wigMint: PublicKey, minRisk = 5, maxRisk = 100) =>
      m.initConfig(keeper, minRisk, maxRisk).accountsStrict({
        admin, config, boostVault, epoch: pda.epoch(0), wigMint,
        program: PROGRAM_ID, programData: pda.programData(), systemProgram: system,
      }).instruction(),
    updateConfig: (
      admin: PublicKey,
      to: { admin?: PublicKey; keeper?: PublicKey; minRisk?: number; maxRisk?: number; maxBoostPerEpoch?: bigint; distributor?: PublicKey; boostTiers?: BoostTier[]; maxBoostRatioBps?: number },
    ) =>
      m.updateConfig(
        to.admin ?? null, to.keeper ?? null, to.minRisk ?? null, to.maxRisk ?? null,
        to.maxBoostPerEpoch === undefined ? null : lamports(to.maxBoostPerEpoch),
        to.distributor ?? null, to.boostTiers ?? null, to.maxBoostRatioBps ?? null,
      )
        .accountsStrict({ admin, config }).instruction(),
    initHouse: (admin: PublicKey) => m.initHouse().accountsStrict({ admin, config, house, systemProgram: system }).instruction(),
    updateHouse: (admin: PublicKey, params: HouseParams) => m.updateHouse(params).accountsStrict({ admin, config, house }).instruction(),
    /** Fund vault: lamports from the admin's wallet. */
    deposit: (admin: PublicKey, amount: bigint) =>
      m.deposit(lamports(amount)).accountsStrict({ admin, config, house, systemProgram: system }).instruction(),
    /** Withdraw from vault: lamports to any address, up to the free balance. */
    withdraw: (admin: PublicKey, amount: bigint, destination: PublicKey) =>
      m.withdraw(lamports(amount)).accountsStrict({ admin, config, house, destination }).instruction(),
    /** Fund boost: raw $WIG from the admin's own $WIG account. */
    fundBoost: (admin: PublicKey, amount: bigint, wigMint: PublicKey, tokenProgram: PublicKey) =>
      m.fundBoost(lamports(amount)).accountsStrict({
        admin, config, boostVault, wigMint, boostWig: pda.boostWig(), adminWig: wigAta(wigMint, admin, tokenProgram), tokenProgram,
      }).instruction(),
    /** Withdraw from boost: raw $WIG to `owner`'s $WIG account, which must exist (see `wigAccountFor`). */
    withdrawBoost: (admin: PublicKey, amount: bigint, owner: PublicKey, wigMint: PublicKey, tokenProgram: PublicKey) =>
      m.withdrawBoost(lamports(amount)).accountsStrict({
        admin, config, boostVault, wigMint, boostWig: pda.boostWig(), destination: wigAta(wigMint, owner, tokenProgram), tokenProgram,
      }).instruction(),
    /** Goes right after `quoteInstruction`. `wigMint`: only if the wallet has a holding account; its $WIG then counts for boost. */
    placeCall: (q: Quote, wigMint: PublicKey | null) =>
      m.placeCall(lamports(q.nonce)).accountsStrict({
        user: q.user, config, house, mint: q.mint, exposure: pda.exposure(q.mint), call: pda.call(q.user, q.nonce),
        holding: wigMint ? pda.holding(q.user) : null, wigMint, instructions: SYSVAR_INSTRUCTIONS_PUBKEY, systemProgram: system,
      }).instruction(),
    /** `hasHolding`: needed while the call reserves $WIG. */
    settleCall: (keeper: PublicKey, c: CallRef, epochId: number | bigint, outcome: Outcome, hasHolding: boolean) =>
      m.settleCall(outcomeArg(outcome) as never).accountsStrict({
        keeper, config, house, exposure: pda.exposure(c.mint), call: c.key, user: c.user, boostVault, epoch: pda.epoch(epochId),
        holding: hasHolding ? pda.holding(c.user) : null,
      }).instruction(),
    refundStaleCall: (signer: PublicKey, c: CallRef, hasHolding: boolean) =>
      m.refundStaleCall().accountsStrict({
        signer, house, exposure: pda.exposure(c.mint), call: c.key, user: c.user, holding: hasHolding ? pda.holding(c.user) : null,
      }).instruction(),
    closeCall: (signer: PublicKey, call: PublicKey, user: PublicKey) =>
      m.closeCall().accountsStrict({ signer, call, user }).instruction(),
    /** `epoch`: the one a hit counts in. */
    releaseCapacity: (signer: PublicKey, call: PublicKey, user: PublicKey, epoch: number | bigint | null) =>
      m.releaseCapacity().accountsStrict({
        signer, call, holding: pda.holding(user), epoch: epoch === null ? null : pda.epoch(epoch),
      }).instruction(),
    initBoost: (admin: PublicKey, wigMint: PublicKey, tokenProgram: PublicKey) =>
      m.initBoost().accountsStrict({
        admin, config, wigMint, boostWig: pda.boostWig(), tokenProgram, systemProgram: system,
      }).instruction(),
    /** `amount`: the wallet's lowest raw $WIG balance over the last 24 hours. */
    setHolding: (keeper: PublicKey, user: PublicKey, amount: bigint) =>
      m.setHolding(lamports(amount)).accountsStrict({
        keeper, config, user, holding: pda.holding(user), systemProgram: system,
      }).instruction(),
    closeHolding: (keeper: PublicKey, user: PublicKey) =>
      m.closeHolding().accountsStrict({ keeper, config, holding: pda.holding(user) }).instruction(),
    setWigPrice: (keeper: PublicKey, price: bigint) =>
      m.setWigPrice(lamports(price)).accountsStrict({ keeper, config }).instruction(),
    closeEpoch: (keeper: PublicKey, id: number) =>
      m.closeEpoch().accountsStrict({
        keeper, config, boostVault, epoch: pda.epoch(id), nextEpoch: pda.epoch(id + 1), systemProgram: system,
      }).instruction(),
    fundEpoch: (keeper: PublicKey, id: number) =>
      m.fundEpoch().accountsStrict({
        keeper, config, boostVault, epoch: pda.epoch(id), boostWig: pda.boostWig(),
      }).instruction(),
    claimBoost: (user: PublicKey, call: PublicKey, epochId: number | bigint, wigMint: PublicKey, tokenProgram: PublicKey) =>
      m.claimBoost().accountsStrict({
        user, config, call, boostVault, epoch: pda.epoch(epochId),
        holding: pda.holding(user), boostClaim: pda.boostClaim(epochId, user), wigMint,
        boostWig: pda.boostWig(), userWig: wigAta(wigMint, user, tokenProgram), tokenProgram, systemProgram: system,
      }).instruction(),
    /** The boost vault's leftover SOL to an address the admin chooses. */
    sweepBoostSol: (signer: PublicKey, destination: PublicKey) =>
      m.sweepBoostSol().accountsStrict({ signer, config, boostVault, destination }).instruction(),
    expireEpoch: (signer: PublicKey, id: number) =>
      m.expireEpoch().accountsStrict({ signer, boostVault, epoch: pda.epoch(id) }).instruction(),
    /** Closes an account left from rounds. `round`: for a position, its round, which must be closed already. */
    closeLegacy: (admin: PublicKey, target: PublicKey, destination: PublicKey, round: PublicKey | null = null) =>
      m.closeLegacy().accountsStrict({ admin, config, target, destination, round }).instruction(),
  } satisfies Record<string, (...args: never[]) => Promise<TransactionInstruction>>;
}

/** Creates `owner`'s $WIG account if it doesn't exist yet, paid by `payer`. Goes before `withdrawBoost`. */
export const wigAccountFor = (payer: PublicKey, owner: PublicKey, wigMint: PublicKey, tokenProgram: PublicKey): TransactionInstruction =>
  createAssociatedTokenAccountIdempotentInstruction(payer, wigAta(wigMint, owner, tokenProgram), owner, wigMint, tokenProgram);

export type TreasuryActionName = "fundVault" | "withdrawVault" | "fundBoost" | "withdrawBoost";
/**
 * One admin move of the treasury, from a TreasuryMoved event. Vault amounts are lamports, boost amounts raw $WIG.
 * `balance` and `free` are after the move.
 */
export type TreasuryMove = {
  action: TreasuryActionName; admin: string; counterparty: string; amount: bigint; balance: bigint; free: bigint; ts: number;
};

/** The treasury moves in a transaction's log messages. */
export function treasuryMoves(program: WigProgram, logs: string[]): TreasuryMove[] {
  const out: TreasuryMove[] = [];
  for (const e of new anchor.EventParser(PROGRAM_ID, new anchor.BorshCoder(program.idl)).parseLogs(logs)) {
    if (e.name !== "treasuryMoved") continue;
    const d = e.data as { action: object; admin: PublicKey; counterparty: PublicKey; amount: anchor.BN; balance: anchor.BN; free: anchor.BN; ts: anchor.BN };
    out.push({
      action: variant<TreasuryActionName>(d.action), admin: d.admin.toBase58(), counterparty: d.counterparty.toBase58(),
      amount: BigInt(d.amount.toString()), balance: BigInt(d.balance.toString()), free: BigInt(d.free.toString()), ts: d.ts.toNumber(),
    });
  }
  return out;
}

/** Lamport value of a raw $WIG amount, rounded the way the program does. */
export const wigValue = (raw: bigint, wigPrice: bigint, decimals: number): bigint =>
  (raw * wigPrice) / (10n ** BigInt(decimals) * BigInt(WIG_PRICE_SCALE));

/** Boost multiplier in percent for a wallet holding `held` of `supply` raw $WIG. */
export const multiplierOf = (tiers: BoostTier[], held: bigint, supply: bigint): number =>
  (held > 0n && tiers.findLast((t) => held * 10_000n >= supply * BigInt(t.minBps))?.multiplierPct) || 100;

export const atRiskOf = (stake: bigint, risk: number): bigint => (stake * BigInt(risk)) / 100n;
/** What a hit pays on top of the stake that wasn't at risk, rounded the way the program does. */
export const payoutOf = (atRisk: bigint, multiplierBps: number): bigint => (atRisk * BigInt(multiplierBps)) / BigInt(MULTIPLIER_ONE);

/** Order must match CallStatus in the program. */
const STATUS_ORDER: CallStatusName[] = ["open", "hit", "miss", "refunded", "void"];
const B58 = anchor.utils.bytes.bs58;
export const callFilters = {
  user: (user: PublicKey) => ({ memcmp: { offset: 8, bytes: user.toBase58() } }),
  status: (s: CallStatusName) => ({ memcmp: { offset: 40, bytes: B58.encode(Buffer.from([STATUS_ORDER.indexOf(s)])) } }),
  /** Calls still reserving $WIG. */
  reserving: () => ({ memcmp: { offset: 41, bytes: B58.encode(Buffer.from([0])) } }),
  mint: (mint: PublicKey) => ({ memcmp: { offset: 42, bytes: mint.toBase58() } }),
};
