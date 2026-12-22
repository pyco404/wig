import * as anchor from "@coral-xyz/anchor";
import { Buffer } from "buffer";
import { PublicKey, SystemProgram, type AccountInfo, type Connection, type TransactionInstruction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import idl from "./idl.json" with { type: "json" };
import type { Wig } from "./idl-types";

const { BN } = anchor;
export type { Wig };
export { idl };

export const PROGRAM_ID = new PublicKey(idl.address);
export const LAMPORTS = 1_000_000_000;
/** Round prices are USD scaled by 1e12. */
export const PRICE_SCALE = 1e12;
/** Config.wigPrice is lamports per whole $WIG scaled by 1e6. */
export const WIG_PRICE_SCALE = 1e6;
export const HOUR = 3600;
export const DAY = 86400;
export type Category = "new" | "established" | "majors";
/** The expiries each kind of token gets, in seconds. Same as CAPS in the program, which holds rounds to it. */
export const EXPIRIES: Record<Category, readonly number[]> = {
  new: [HOUR / 4, HOUR, 4 * HOUR],
  established: [HOUR, 4 * HOUR, DAY],
  majors: [HOUR, 4 * HOUR, DAY, 7 * DAY],
};
/** "15m", "4h", "24h", "7d". Any length works, as rounds of a dropped expiry can still be running. */
export const durationLabel = (s: number): string =>
  s > DAY ? `${s / DAY}d` : s >= HOUR ? `${s / HOUR}h` : s >= 60 ? `${s / 60}m` : `${s}s`;
/** Where a round's cap is in `Config.maxMoveBps`. */
export const capSlot = (category: Category, duration: number): number =>
  (Object.keys(EXPIRIES) as Category[]).flatMap((c) => EXPIRIES[c].map((d) => [c, d] as const)).findIndex(([c, d]) => c === category && d === duration);
/** Default caps, in the order of `capSlot`: the Up move that wins the most, in basis points. */
export const DEFAULT_CAPS = [2500, 5000, 10_000, 2000, 4000, 10_000, 200, 500, 1000, 2000];
const BPF_LOADER_UPGRADEABLE = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");

export type SideName = "up" | "down";
export type StatusName = "open" | "locked" | "upWon" | "downWon" | "flat" | "cancelled";
export type WigProgram = anchor.Program<Wig>;
export type RoundAccount = anchor.IdlAccounts<Wig>["round"];
export type PositionAccount = anchor.IdlAccounts<Wig>["position"];
export type ConfigAccount = anchor.IdlAccounts<Wig>["config"];
export type MarketAccount = anchor.IdlAccounts<Wig>["market"];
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
  boostVault: () => find(Buffer.from("boost_vault")),
  epoch: (id: number | bigint | anchor.BN) => find(Buffer.from("epoch"), u64(id)),
  market: (mint: PublicKey, duration: number) => find(Buffer.from("market"), mint.toBuffer(), i64(duration)),
  round: (mint: PublicKey, duration: number, id: number | bigint | anchor.BN) =>
    find(Buffer.from("round"), mint.toBuffer(), i64(duration), u64(id)),
  /** What a wallet's $WIG counts for: its 24h minimum balance. */
  holding: (user: PublicKey) => find(Buffer.from("holding"), user.toBuffer()),
  /** Token account holding the boost pot. Deposit $WIG here. */
  boostWig: () => find(Buffer.from("boost_wig")),
  boostClaim: (epoch: number | bigint | anchor.BN, user: PublicKey) =>
    find(Buffer.from("boost_claim"), u64(epoch), user.toBuffer()),
  vault: (round: PublicKey) => find(Buffer.from("vault"), round.toBuffer()),
  position: (round: PublicKey, user: PublicKey) => find(Buffer.from("position"), round.toBuffer(), user.toBuffer()),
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

type Ref = { key: PublicKey; mint: PublicKey; duration: number };
const system = SystemProgram.programId;
const lamports = (v: bigint | number) => new BN(v.toString());

/** One builder per instruction, with every account filled in. */
export function instructions(program: WigProgram) {
  const m = program.methods;
  const config = pda.config();
  const boostVault = pda.boostVault();
  return {
    initConfig: (admin: PublicKey, keeper: PublicKey, wigMint: PublicKey, minRisk = 5, maxRisk = 100) =>
      m.initConfig(keeper, minRisk, maxRisk).accountsStrict({
        admin, config, boostVault, epoch: pda.epoch(0), wigMint,
        program: PROGRAM_ID, programData: pda.programData(), systemProgram: system,
      }).instruction(),
    updateConfig: (
      admin: PublicKey,
      to: { admin?: PublicKey; keeper?: PublicKey; minRisk?: number; maxRisk?: number; maxBoostPerEpoch?: bigint; winFeeBps?: number; distributor?: PublicKey; maxMoveBps?: number[]; boostTiers?: BoostTier[]; maxBoostRatioBps?: number },
    ) =>
      m.updateConfig(
        to.admin ?? null, to.keeper ?? null, to.minRisk ?? null, to.maxRisk ?? null,
        to.maxBoostPerEpoch === undefined ? null : lamports(to.maxBoostPerEpoch),
        to.winFeeBps ?? null, to.distributor ?? null, to.maxMoveBps ?? null, to.boostTiers ?? null, to.maxBoostRatioBps ?? null,
      )
        .accountsStrict({ admin, config }).instruction(),
    /** After upgrading from a version without move caps or boost tiers. */
    upgradeConfig: (admin: PublicKey) => m.upgradeConfig().accountsStrict({ admin, config, systemProgram: system }).instruction(),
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
    /** `epoch`: the one the round counts in, for a winning position. */
    releaseCapacity: (signer: PublicKey, round: PublicKey, user: PublicKey, epoch: number | null) =>
      m.releaseCapacity().accountsStrict({
        signer, position: pda.position(round, user), round, holding: pda.holding(user), epoch: epoch === null ? null : pda.epoch(epoch),
      }).instruction(),
    setWigPrice: (keeper: PublicKey, price: bigint) =>
      m.setWigPrice(lamports(price)).accountsStrict({ keeper, config }).instruction(),
    /** `payer` puts up the round's rent and gets it back when the round closes. Both must sign. */
    createRound: (keeper: PublicKey, mint: PublicKey, category: Category, duration: number, id: number | bigint, payer = keeper) => {
      const round = pda.round(mint, duration, id);
      const kind = category === "new" ? { new: {} } : category === "established" ? { established: {} } : { majors: {} };
      return m.createRound(mint, new BN(duration), kind).accountsStrict({
        keeper, payer, config, market: pda.market(mint, duration), round, vault: pda.vault(round), systemProgram: system,
      }).instruction();
    },
    /** `wigMint`: only if the wallet has a holding account. Its $WIG then counts for boost. */
    placeCall: (
      user: PublicKey, round: PublicKey, side: SideName, stake: bigint, risk: number, wigMint: PublicKey | null,
    ) =>
      m.placeCall(side === "up" ? { up: {} } : { down: {} }, lamports(stake), risk).accountsStrict({
        user, config, round, vault: pda.vault(round), position: pda.position(round, user),
        holding: wigMint ? pda.holding(user) : null, wigMint, systemProgram: system,
      }).instruction(),
    lockRound: (keeper: PublicKey, r: Ref, price: bigint) =>
      m.lockRound(lamports(price)).accountsStrict({
        keeper, config, market: pda.market(r.mint, r.duration), round: r.key,
      }).instruction(),
    settleRound: (keeper: PublicKey, round: PublicKey, epochId: number | bigint, price: bigint) =>
      m.settleRound(lamports(price)).accountsStrict({
        keeper, config, round, boostVault, epoch: pda.epoch(epochId),
      }).instruction(),
    cancelRound: (signer: PublicKey, r: Ref) =>
      m.cancelRound().accountsStrict({ signer, market: pda.market(r.mint, r.duration), round: r.key }).instruction(),
    /** `hasHolding`: whether the user has a holding account. Needed while the position reserves $WIG. */
    claim: (user: PublicKey, round: PublicKey, hasHolding: boolean) =>
      m.claim().accountsStrict({
        user, round, vault: pda.vault(round), position: pda.position(round, user), boostVault, config,
        holding: hasHolding ? pda.holding(user) : null,
      }).instruction(),
    closeRound: (keeper: PublicKey, round: PublicKey, rentPayer: PublicKey) =>
      m.closeRound().accountsStrict({ keeper, config, round, vault: pda.vault(round), rentPayer }).instruction(),
    closePosition: (user: PublicKey, round: PublicKey) =>
      m.closePosition().accountsStrict({ user, position: pda.position(round, user), round }).instruction(),
    closeEpoch: (keeper: PublicKey, id: number) =>
      m.closeEpoch().accountsStrict({
        keeper, config, boostVault, epoch: pda.epoch(id), nextEpoch: pda.epoch(id + 1), systemProgram: system,
      }).instruction(),
    fundEpoch: (keeper: PublicKey, id: number) =>
      m.fundEpoch().accountsStrict({
        keeper, config, boostVault, epoch: pda.epoch(id), boostWig: pda.boostWig(),
      }).instruction(),
    claimBoost: (user: PublicKey, round: PublicKey, epochId: number, wigMint: PublicKey, tokenProgram: PublicKey) =>
      m.claimBoost().accountsStrict({
        user, config, position: pda.position(round, user), boostVault, epoch: pda.epoch(epochId),
        holding: pda.holding(user), boostClaim: pda.boostClaim(epochId, user), wigMint,
        boostWig: pda.boostWig(), userWig: wigAta(wigMint, user, tokenProgram), tokenProgram, systemProgram: system,
      }).instruction(),
    /** `signer`: the distribution wallet, or the admin. */
    sweepBoostSol: (signer: PublicKey, destination: PublicKey) =>
      m.sweepBoostSol().accountsStrict({ signer, config, boostVault, destination }).instruction(),
    expireEpoch: (signer: PublicKey, id: number) =>
      m.expireEpoch().accountsStrict({ signer, boostVault, epoch: pda.epoch(id) }).instruction(),
  } satisfies Record<string, (...args: never[]) => Promise<TransactionInstruction>>;
}

/** A move factor of 1: the price went as far as the cap, or further. */
export const FACTOR_ONE = 1_000_000_000_000n;

/** log2(hi / lo) with 48 fractional bits, exactly as the program works it out. */
function log2(hi: bigint, lo: bigint): bigint {
  const ratio = (hi << 63n) / lo;
  const whole = BigInt(ratio.toString(2).length - 64);
  let y = ratio >> whole;
  let log = whole << 48n;
  for (let bit = 47n; bit >= 0n; bit--) {
    y = (y * y) >> 63n;
    if (y >> 64n) {
      y >>= 1n;
      log |= 1n << bit;
    }
  }
  return log;
}

/** How far the price went towards the cap, 0 to FACTOR_ONE: min(|ln(end / start)| / ln(1 + cap), 1). Raw round prices. */
export function moveFactor(start: bigint, end: bigint, maxMoveBps: number): bigint {
  if (start <= 0n || end <= 0n) return 0n;
  const [hi, lo] = start > end ? [start, end] : [end, start];
  const cap = 10_000n + BigInt(maxMoveBps);
  if (hi * 10_000n >= lo * cap) return FACTOR_ONE;
  return (log2(hi, lo) * FACTOR_ONE) / log2(cap, 10_000n);
}

/** What a call that was wrong pays, rounded up. */
export const lossOf = (atRisk: bigint, factor: bigint): bigint => atRisk - (atRisk * (FACTOR_ONE - factor)) / FACTOR_ONE;

/** Winnings before the fee, for a call that is part of `mySide`. */
export const winOf = (atRisk: bigint, mySide: bigint, otherSide: bigint, factor: bigint): bigint =>
  mySide === 0n ? 0n : (atRisk * ((otherSide * factor) / FACTOR_ONE)) / mySide;

/** The part of some winnings that goes to the boost vault, rounded the way the program does. */
export const winFee = (winnings: bigint, bps: number): bigint => (winnings * BigInt(bps)) / 10_000n;

/** Lamport value of a raw $WIG amount, rounded the way the program does. */
export const wigValue = (raw: bigint, wigPrice: bigint, decimals: number): bigint =>
  (raw * wigPrice) / (10n ** BigInt(decimals) * BigInt(WIG_PRICE_SCALE));

/** Boost multiplier in percent for a wallet holding `held` of `supply` raw $WIG. */
export const multiplierOf = (tiers: BoostTier[], held: bigint, supply: bigint): number =>
  (held > 0n && tiers.findLast((t) => held * 10_000n >= supply * BigInt(t.minBps))?.multiplierPct) || 100;

/** How long after a missed lock or settle anyone can refund a round. */
export const refundDelay = (duration: number): number => Math.max(HOUR, duration);

export const atRiskOf = (stake: bigint, risk: number): bigint => (stake * BigInt(risk)) / 100n;

/** Order must match RoundStatus in the program. */
const STATUS_ORDER: StatusName[] = ["open", "locked", "upWon", "downWon", "flat", "cancelled"];
const B58 = anchor.utils.bytes.bs58;
export const roundFilters = {
  mint: (mint: PublicKey) => ({ memcmp: { offset: 8, bytes: mint.toBase58() } }),
  status: (s: StatusName) => ({ memcmp: { offset: 40, bytes: B58.encode(Buffer.from([STATUS_ORDER.indexOf(s)])) } }),
};
export const positionFilters = {
  /** Positions still reserving $WIG. */
  reserving: () => ({ memcmp: { offset: 72, bytes: B58.encode(Buffer.from([0])) } }),
  round: (round: PublicKey) => ({ memcmp: { offset: 8, bytes: round.toBase58() } }),
  user: (user: PublicKey) => ({ memcmp: { offset: 40, bytes: user.toBase58() } }),
};
