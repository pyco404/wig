import { existsSync, readFileSync } from "node:fs";
import { Keypair } from "@solana/web3.js";

if (existsSync(".env")) process.loadEnvFile(".env");

const str = (name: string, fallback?: string): string => {
  const v = process.env[name] || fallback;
  if (v === undefined) throw new Error(`Missing env var ${name}`);
  return v;
};
const num = (name: string, fallback: number): number => {
  const v = Number(process.env[name] || fallback);
  if (!Number.isFinite(v)) throw new Error(`Env var ${name} must be a number`);
  return v;
};

export const config = {
  rpcUrl: str("RPC_URL", "https://api.devnet.solana.com"),
  /** The public devnet RPC allows 40 calls of one kind per 10 seconds. */
  rpcPerSecond: num("RPC_REQUESTS_PER_SECOND", 4),
  wigPriceMint: process.env.WIG_PRICE_MINT || null,
  wigPriceSol: num("WIG_PRICE_SOL", 0),
  maxTokens: num("MAX_TOKENS", 10),
  minAgeMinutes: num("MIN_AGE_MINUTES", 30),
  maxAgeDays: num("MAX_AGE_DAYS", 30),
  minLiquiditySol: num("MIN_LIQUIDITY_SOL", 50),
  durations: str("DURATIONS_SECONDS", "3600,14400,86400,604800,2592000").split(",").map(Number),
  twapWindow: num("TWAP_WINDOW_SECONDS", 300),
  sampleSeconds: num("SAMPLE_SECONDS", 10),
  maxDeviation: num("MAX_SOURCE_DEVIATION", 0.1),
  retentionDays: num("ROUND_RETENTION_DAYS", 30),
  /** Boost counts the lowest $WIG balance over this window, sampled about once per interval. */
  holdWindow: num("HOLD_WINDOW_SECONDS", 86400),
  snapshotSeconds: num("SNAPSHOT_SECONDS", 3600),
  /** Lamport value a wallet's 24h minimum needs before the keeper pays for its holding account. */
  minHolding: BigInt(Math.round(num("MIN_HOLDING_SOL", 0.05) * 1e9)),
  dbPath: str("DB_PATH", "./keeper.db"),
  distribution: {
    chunks: num("SWAP_CHUNKS", 6),
    leadSeconds: num("SWAP_LEAD_SECONDS", 3600),
    keep: BigInt(Math.round(num("DISTRIBUTION_KEEP_SOL", 0.05) * 1e9)),
    minimum: BigInt(Math.round(num("DISTRIBUTION_MIN_SOL", 0.05) * 1e9)),
  },
  jupiterApiKey: process.env.JUPITER_API_KEY || null,
};

export function loadKeypair(path = str("KEEPER_KEYPAIR")): Keypair {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));
}

/** The MVP must never touch mainnet with a signer. */
export async function assertNotMainnet(connection: { getGenesisHash(): Promise<string> }) {
  if ((await connection.getGenesisHash()) === "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d") {
    throw new Error("RPC_URL points at mainnet. This build only runs on devnet or localnet.");
  }
}
