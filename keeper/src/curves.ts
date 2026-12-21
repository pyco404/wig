import { PublicKey } from "@solana/web3.js";
import { WSOL } from "./jupiter";
import { type Account, accounts, accountsWith, type MintInfo } from "./mainnet";
import { DBC_PROGRAM, LAUNCHLAB_PROGRAM, PUMP_PROGRAM } from "./launchpads";

/** A token's bonding curve. Prices and reserves are in raw units. */
export type Curve = {
  /** False once the token has moved to a pool, or when the curve's shape isn't one we can price. */
  active: boolean;
  /** Raw quote units per raw token unit. */
  price: number;
  /** Raw quote actually paid in. */
  reserve: number;
  /** Null when it is in the curve's config instead. */
  quote: string | null;
};
export type FoundCurve = { address: string; program: string; quote: string; feeWallet: string | null; curve: Curve };

const key = (d: Buffer, at: number) => new PublicKey(d.subarray(at, at + 32)).toBase58();
const u64 = (d: Buffer, at: number) => Number(d.readBigUInt64LE(at));
const u128 = (d: Buffer, at: number) => Number(d.readBigUInt64LE(at) + (d.readBigUInt64LE(at + 8) << 64n));

const LAUNCHLAB_SIZE = 429;
const DBC_SIZE = 424;
const NO_KEY = PublicKey.default.toBase58();

export function decodeCurve({ owner, data: d }: Account): Curve | null {
  if (owner === PUMP_PROGRAM && d.length >= 49) {
    const quote = d.length >= 115 ? key(d, 83) : NO_KEY;
    return { active: d[48] === 0, price: u64(d, 16) / u64(d, 8), reserve: u64(d, 32), quote: quote === NO_KEY ? WSOL : quote };
  }
  if (owner === LAUNCHLAB_PROGRAM && d.length === LAUNCHLAB_SIZE) {
    // Constant product over virtual plus real reserves. Status 0 is trading, 1 is migrating, 2 has migrated.
    return { active: d[17] === 0, price: (u64(d, 45) + u64(d, 61)) / (u64(d, 37) - u64(d, 53)), reserve: u64(d, 61), quote: key(d, 237) };
  }
  if (owner === DBC_PROGRAM && d.length === DBC_SIZE) {
    return { active: d[305] === 0, price: (u128(d, 280) / 2 ** 64) ** 2, reserve: u64(d, 240), quote: null };
  }
  return null;
}

/** USD per whole token. */
export function curveUsd(c: Curve, token: MintInfo, quote: MintInfo, quoteUsd: number): number {
  return c.price * 10 ** (token.decimals - quote.decimals) * quote.multiplier * quoteUsd;
}
/** USD value of the quote paid in. */
export const reserveUsd = (c: Curve, quote: MintInfo, quoteUsd: number) => (c.reserve / 10 ** quote.decimals) * quote.multiplier * quoteUsd;

const pumpCurve = (mint: string) =>
  PublicKey.findProgramAddressSync([Buffer.from("bonding-curve"), new PublicKey(mint).toBuffer()], new PublicKey(PUMP_PROGRAM))[0].toBase58();

/**
 * Finds the bonding curve each token was launched on, finished ones included. Tokens launched elsewhere are left out.
 * `programs` narrows where to look for a token, because each search is a slow request.
 */
export async function findCurves(mints: string[], programs = (_mint: string) => [LAUNCHLAB_PROGRAM, DBC_PROGRAM]): Promise<Map<string, FoundCurve>> {
  const out = new Map<string, FoundCurve>();
  const pump = mints.map(pumpCurve);
  (await accounts(pump)).forEach((a, i) => {
    const curve = a && decodeCurve(a);
    if (curve) out.set(mints[i], { address: pump[i], program: PUMP_PROGRAM, quote: curve.quote!, feeWallet: null, curve });
  });
  await Promise.all(mints.filter((m) => !out.has(m)).map(async (mint) => {
    const [[lab], [dbc]] = await Promise.all([
      programs(mint).includes(LAUNCHLAB_PROGRAM) ? accountsWith(LAUNCHLAB_PROGRAM, LAUNCHLAB_SIZE, 205, mint) : [],
      programs(mint).includes(DBC_PROGRAM) ? accountsWith(DBC_PROGRAM, DBC_SIZE, 136, mint) : [],
    ]);
    if (lab) {
      const d = lab.account.data;
      const curve = decodeCurve(lab.account)!;
      const [global, platform] = await accounts([key(d, 141), key(d, 173)]);
      // Raydium also has fixed-price and linear curves, which need other formulas.
      if (global?.data[16] !== 0) curve.active = false;
      out.set(mint, { address: lab.address, program: LAUNCHLAB_PROGRAM, quote: curve.quote!, feeWallet: platform && key(platform.data, 16), curve });
    } else if (dbc) {
      const [config] = await accounts([key(dbc.account.data, 72)]);
      if (!config) return;
      out.set(mint, {
        address: dbc.address, program: DBC_PROGRAM, quote: key(config.data, 8), feeWallet: key(config.data, 40), curve: decodeCurve(dbc.account)!,
      });
    }
  }));
  return out;
}
