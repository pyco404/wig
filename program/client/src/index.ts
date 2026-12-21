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

/** The user's $WIG account and raw balance, or null if they have none. */
export async function findWigAccount(connection: Connection, mint: PublicKey, user: PublicKey) {
  const keys = [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].map((p) => wigAta(mint, user, p));
  const infos: (AccountInfo<Buffer> | null)[] = await connection.getMultipleAccountsInfo(keys);
  const i = infos.findIndex((a) => a !== null && a.data.length >= 72);
  return i < 0 ? null : { address: keys[i], amount: Buffer.from(infos[i]!.data).readBigUInt64LE(64) };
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
      to: { admin?: PublicKey; keeper?: PublicKey; minRisk?: number; maxRisk?: number },
    ) =>
      m.updateConfig(to.admin ?? null, to.keeper ?? null, to.minRisk ?? null, to.maxRisk ?? null)
        .accountsStrict({ admin, config }).instruction(),
    setWigPrice: (keeper: PublicKey, price: bigint) =>
      m.setWigPrice(lamports(price)).accountsStrict({ keeper, config }).instruction(),
    createRound: (keeper: PublicKey, mint: PublicKey, duration: number, id: number | bigint) => {
      const round = pda.round(mint, duration, id);
      return m.createRound(mint, new BN(duration)).accountsStrict({
        keeper, config, market: pda.market(mint, duration), round, vault: pda.vault(round), systemProgram: system,
      }).instruction();
    },
    placeCall: (
      user: PublicKey, round: PublicKey, side: SideName, stake: bigint, risk: number, wigAccount: PublicKey | null,
    ) =>
      m.placeCall(side === "up" ? { up: {} } : { down: {} }, lamports(stake), risk).accountsStrict({
        user, config, round, vault: pda.vault(round), position: pda.position(round, user), wigAccount,
        systemProgram: system,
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
    claim: (user: PublicKey, round: PublicKey) =>
      m.claim().accountsStrict({
        user, round, vault: pda.vault(round), position: pda.position(round, user), boostVault,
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
      m.fundEpoch().accountsStrict({ keeper, config, boostVault, epoch: pda.epoch(id) }).instruction(),
    claimBoost: (user: PublicKey, round: PublicKey, epochId: number, wigAccount: PublicKey | null) =>
      m.claimBoost().accountsStrict({
        user, config, position: pda.position(round, user), boostVault, epoch: pda.epoch(epochId), wigAccount,
      }).instruction(),
    expireEpoch: (signer: PublicKey, id: number) =>
      m.expireEpoch().accountsStrict({ signer, boostVault, epoch: pda.epoch(id) }).instruction(),
  } satisfies Record<string, (...args: never[]) => Promise<TransactionInstruction>>;
}

/** floor(at_risk * other / (mine + at_risk)): winnings if this call were added now and nothing else changed. */
export function estimateWin(atRisk: bigint, mySide: bigint, otherSide: bigint): bigint {
  const total = mySide + atRisk;
  return total === 0n ? 0n : (atRisk * otherSide) / total;
}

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
};
