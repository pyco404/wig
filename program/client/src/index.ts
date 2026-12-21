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
export const DURATIONS = [HOUR, 4 * HOUR, DAY, 7 * DAY, 30 * DAY] as const;
export const DURATION_LABELS: Record<number, string> = {
  15: "15s",
  [HOUR]: "1h",
  [4 * HOUR]: "4h",
  [DAY]: "24h",
  [7 * DAY]: "7d",
  [30 * DAY]: "30d",
};
const BPF_LOADER_UPGRADEABLE = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");

export type SideName = "up" | "down";
export type StatusName = "open" | "locked" | "upWon" | "downWon" | "flat" | "cancelled";
export type WigProgram = anchor.Program<Wig>;
export type RoundAccount = anchor.IdlAccounts<Wig>["round"];
export type PositionAccount = anchor.IdlAccounts<Wig>["position"];
export type ConfigAccount = anchor.IdlAccounts<Wig>["config"];
export type MarketAccount = anchor.IdlAccounts<Wig>["market"];
export type EpochAccount = anchor.IdlAccounts<Wig>["boostEpoch"];
export type UserStakeAccount = anchor.IdlAccounts<Wig>["userStake"];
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
  stake: (user: PublicKey) => find(Buffer.from("stake"), user.toBuffer()),
  stakeVault: () => find(Buffer.from("stake_vault")),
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
export const tokenAmount = (data: Uint8Array): bigint => Buffer.from(data).readBigUInt64LE(64);

/** The user's $WIG account and raw balance, or null if they have none. */
export async function findWigAccount(connection: Connection, mint: PublicKey, user: PublicKey) {
  const programs = [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID];
  const keys = programs.map((p) => wigAta(mint, user, p));
  const infos: (AccountInfo<Buffer> | null)[] = await connection.getMultipleAccountsInfo(keys);
  const i = infos.findIndex((a) => a !== null && a.data.length >= 72);
  return i < 0 ? null : { address: keys[i], tokenProgram: programs[i], amount: tokenAmount(infos[i]!.data) };
}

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
      to: { admin?: PublicKey; keeper?: PublicKey; minRisk?: number; maxRisk?: number; maxBoostPerEpoch?: bigint },
    ) =>
      m.updateConfig(
        to.admin ?? null, to.keeper ?? null, to.minRisk ?? null, to.maxRisk ?? null,
        to.maxBoostPerEpoch === undefined ? null : lamports(to.maxBoostPerEpoch),
      )
        .accountsStrict({ admin, config }).instruction(),
    initStaking: (admin: PublicKey, wigMint: PublicKey, tokenProgram: PublicKey) =>
      m.initStaking().accountsStrict({
        admin, config, wigMint, stakeVault: pda.stakeVault(), boostWig: pda.boostWig(), tokenProgram, systemProgram: system,
      }).instruction(),
    /** Amounts are raw $WIG units. */
    stakeWig: (user: PublicKey, wigMint: PublicKey, tokenProgram: PublicKey, amount: bigint) =>
      m.stakeWig(lamports(amount)).accountsStrict({
        user, config, userStake: pda.stake(user), wigMint, userWig: wigAta(wigMint, user, tokenProgram),
        stakeVault: pda.stakeVault(), tokenProgram, systemProgram: system,
      }).instruction(),
    requestUnstake: (user: PublicKey, amount: bigint) =>
      m.requestUnstake(lamports(amount)).accountsStrict({ user, config, userStake: pda.stake(user) }).instruction(),
    withdrawWig: (user: PublicKey, wigMint: PublicKey, tokenProgram: PublicKey) =>
      m.withdrawWig().accountsStrict({
        user, config, userStake: pda.stake(user), wigMint, userWig: wigAta(wigMint, user, tokenProgram),
        stakeVault: pda.stakeVault(), tokenProgram,
      }).instruction(),
    releaseCapacity: (signer: PublicKey, round: PublicKey, user: PublicKey) =>
      m.releaseCapacity().accountsStrict({
        signer, position: pda.position(round, user), round, userStake: pda.stake(user),
      }).instruction(),
    setWigPrice: (keeper: PublicKey, price: bigint) =>
      m.setWigPrice(lamports(price)).accountsStrict({ keeper, config }).instruction(),
    createRound: (keeper: PublicKey, mint: PublicKey, duration: number, id: number | bigint) => {
      const round = pda.round(mint, duration, id);
      return m.createRound(mint, new BN(duration)).accountsStrict({
        keeper, config, market: pda.market(mint, duration), round, vault: pda.vault(round), systemProgram: system,
      }).instruction();
    },
    placeCall: (
      user: PublicKey, round: PublicKey, side: SideName, stake: bigint, risk: number, hasStake: boolean,
    ) =>
      m.placeCall(side === "up" ? { up: {} } : { down: {} }, lamports(stake), risk).accountsStrict({
        user, config, round, vault: pda.vault(round), position: pda.position(round, user),
        userStake: hasStake ? pda.stake(user) : null, systemProgram: system,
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
    /** `hasStake`: whether the user has a stake account. */
    claim: (user: PublicKey, round: PublicKey, hasStake: boolean) =>
      m.claim().accountsStrict({
        user, round, vault: pda.vault(round), position: pda.position(round, user), boostVault,
        userStake: hasStake ? pda.stake(user) : null,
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
        userStake: pda.stake(user), boostClaim: pda.boostClaim(epochId, user), wigMint,
        boostWig: pda.boostWig(), stakeVault: pda.stakeVault(), tokenProgram, systemProgram: system,
      }).instruction(),
    sweepBoostSol: (admin: PublicKey, destination: PublicKey) =>
      m.sweepBoostSol().accountsStrict({ admin, config, boostVault, destination }).instruction(),
    expireEpoch: (signer: PublicKey, id: number) =>
      m.expireEpoch().accountsStrict({ signer, boostVault, epoch: pda.epoch(id) }).instruction(),
  } satisfies Record<string, (...args: never[]) => Promise<TransactionInstruction>>;
}

/** floor(at_risk * other / (mine + at_risk)): winnings if this call were added now and nothing else changed. */
export function estimateWin(atRisk: bigint, mySide: bigint, otherSide: bigint): bigint {
  const total = mySide + atRisk;
  return total === 0n ? 0n : (atRisk * otherSide) / total;
}

/** Lamport value of a raw $WIG amount, rounded the way the program does. */
export const wigValue = (raw: bigint, wigPrice: bigint, decimals: number): bigint =>
  (raw * wigPrice) / (10n ** BigInt(decimals) * BigInt(WIG_PRICE_SCALE));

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
  round: (round: PublicKey) => ({ memcmp: { offset: 8, bytes: round.toBase58() } }),
  user: (user: PublicKey) => ({ memcmp: { offset: 40, bytes: user.toBase58() } }),
  /** Positions still reserving staked $WIG. */
  reserving: () => ({ memcmp: { offset: 72, bytes: B58.encode(Buffer.from([0])) } }),
};
