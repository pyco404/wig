import { Connection, PublicKey } from "@solana/web3.js";
import { WSOL } from "./jupiter";

const PUMP = new PublicKey("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");
const PUMP_AMM = new PublicKey("pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA");
const find = (seeds: Buffer[], program: PublicKey) => PublicKey.findProgramAddressSync(seeds, program)[0];

export const curveAddress = (mint: PublicKey) => find([Buffer.from("bonding-curve"), mint.toBuffer()], PUMP);

/** The pool pump.fun creates when a token graduates (index 0, quoted in SOL). */
export const canonicalPool = (mint: PublicKey) => {
  const authority = find([Buffer.from("pool-authority"), mint.toBuffer()], PUMP);
  return find(
    [Buffer.from("pool"), Buffer.from([0, 0]), authority.toBuffer(), mint.toBuffer(), new PublicKey(WSOL).toBuffer()],
    PUMP_AMM,
  );
};

/** SOL per token from a live bonding curve, or null once it has graduated. */
export function curvePrice(data: Buffer, decimals: number): number | null {
  if (data.length < 49 || data[48] !== 0) return null;
  const token = Number(data.readBigUInt64LE(8)) / 10 ** decimals;
  const sol = Number(data.readBigUInt64LE(16)) / 1e9;
  return token > 0 && sol > 0 ? sol / token : null;
}

export type Pool = { base: PublicKey; quote: PublicKey; virtualQuote: bigint };

/** Fields of a PumpSwap pool. Newer pools add virtual quote reserves (i128 at 245) to the pricing. */
export function parsePool(data: Buffer, mint: PublicKey): Pool | null {
  if (data.length < 203) return null;
  if (!mint.equals(new PublicKey(data.subarray(43, 75)))) return null;
  if (new PublicKey(data.subarray(75, 107)).toBase58() !== WSOL) return null;
  const virtualQuote =
    data.length >= 261 ? data.readBigUInt64LE(245) + (data.readBigInt64LE(253) << 64n) : 0n;
  return { base: new PublicKey(data.subarray(139, 171)), quote: new PublicKey(data.subarray(171, 203)), virtualQuote };
}

export function poolPrice(pool: Pool, base: bigint, quote: bigint, decimals: number): number | null {
  const sol = Number(quote + pool.virtualQuote) / 1e9;
  const token = Number(base) / 10 ** decimals;
  return token > 0 && sol > 0 ? sol / token : null;
}

async function accounts(connection: Connection, keys: PublicKey[]): Promise<(Buffer | null)[]> {
  const out: (Buffer | null)[] = [];
  for (let i = 0; i < keys.length; i += 100) {
    const infos = await connection.getMultipleAccountsInfo(keys.slice(i, i + 100), "confirmed");
    out.push(...infos.map((a) => (a ? Buffer.from(a.data) : null)));
  }
  return out;
}

/** Reads pump.fun's own on-chain state: SOL per token by mint. */
export class PumpReader {
  constructor(private connection: Connection) {}

  async solPrices(mints: string[]): Promise<Map<string, number>> {
    const keys = mints.map((m) => new PublicKey(m));
    const n = mints.length;
    const first = await accounts(this.connection, [...keys, ...keys.map(curveAddress), ...keys.map(canonicalPool)]);
    const out = new Map<string, number>();
    const pools: { mint: string; decimals: number; pool: Pool }[] = [];
    for (let i = 0; i < n; i++) {
      const [mint, curve, pool] = [first[i], first[n + i], first[2 * n + i]];
      if (!mint || !curve) continue;
      const decimals = mint[44];
      const onCurve = curvePrice(curve, decimals);
      if (onCurve !== null) out.set(mints[i], onCurve);
      else if (pool) {
        const parsed = parsePool(pool, keys[i]);
        if (parsed) pools.push({ mint: mints[i], decimals, pool: parsed });
      }
    }
    const vaults = await accounts(this.connection, pools.flatMap(({ pool }) => [pool.base, pool.quote]));
    pools.forEach(({ mint, decimals, pool }, i) => {
      const [base, quote] = [vaults[2 * i], vaults[2 * i + 1]];
      if (!base || !quote) return;
      const price = poolPrice(pool, base.readBigUInt64LE(64), quote.readBigUInt64LE(64), decimals);
      if (price !== null) out.set(mint, price);
    });
    return out;
  }
}
