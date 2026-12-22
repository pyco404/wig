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
  /** Read-only: bonding curves and launchpads are looked up on mainnet, whichever cluster calls run on. */
  mainnetRpcUrl: str("MAINNET_RPC_URL", "https://api.mainnet-beta.solana.com"),
  mainnetPerSecond: num("MAINNET_REQUESTS_PER_SECOND", 4),
  apiPort: num("API_PORT", 8787),
  apiHost: str("API_HOST", "127.0.0.1"),
  /** Needed whenever the API listens beyond this machine: the app sends it as a bearer token. */
  apiToken: process.env.KEEPER_API_TOKEN || null,
  /** Setup only: the most one call may pay, in % of the vault. 1 by default; devnet may set up to 10 (with the devnet program build). */
  maxPayoutPct: num("MAX_PAYOUT_PCT", 1),
  /** Setup only: the most one token's calls may pay in a UTC day, paid plus still open, in % of the vault. 3 by default. */
  maxTokenDailyPct: num("MAX_TOKEN_DAILY_PCT", 3),
  wigPriceMint: process.env.WIG_PRICE_MINT || null,
  wigPriceSol: num("WIG_PRICE_SOL", 0),
  /** Tokens whose prices are always recorded, for odds: the busiest of each kind over 24 hours, plus majors. */
  newTokens: num("NEW_TOKENS", 100),
  establishedTokens: num("ESTABLISHED_TOKENS", 50),
  listingSeconds: num("LISTING_SECONDS", 3600),
  /** Tokens that were called stay tracked this long after their last call. */
  callTrackingSeconds: num("CALL_TRACKING_HOURS", 48) * 3600,
  /** Limits everything above together, to bound RPC and price requests. */
  maxTracked: num("MAX_TRACKED_TOKENS", 500),
  concurrency: num("CONCURRENT_TRANSACTIONS", 8),
  minAgeMinutes: num("MIN_AGE_MINUTES", 30),
  maxAgeDays: num("MAX_AGE_DAYS", 30),
  minLiquidityUsd: num("MIN_LIQUIDITY_USD", 8000),
  /** How often tracked tokens' liquidity is measured again. */
  liquiditySeconds: num("LIQUIDITY_SECONDS", 300),
  establishedLiquidityUsd: num("ESTABLISHED_MIN_LIQUIDITY_USD", 500_000),
  establishedVolumeUsd: num("ESTABLISHED_MIN_VOLUME_USD", 250_000),
  /** Calls need tokens worth this much (price × supply) with this much liquidity. Majors are exempt. */
  minMarketCapUsd: num("MIN_MARKET_CAP_USD", 100_000),
  callMinLiquidityUsd: num("CALL_MIN_LIQUIDITY_USD", 20_000),
  /** Open calls' tokens are sampled this often; a hit is judged by the TWAP of those samples over `twapWindow`. */
  sampleSeconds: num("SAMPLE_SECONDS", 10),
  twapWindow: num("TWAP_WINDOW_SECONDS", 300),
  /** A call without prices for this long, and no hit or collapse, is refunded. */
  maxGapSeconds: num("MAX_GAP_SECONDS", 600),
  /** A token down more than 90% whose prices stopped this long ago is dead. */
  deadAfterSeconds: num("DEAD_AFTER_SECONDS", 60),
  /** ... and this often while down more than 50%, so a rug that vanishes fast is still seen. */
  fallingSeconds: num("FALLING_SECONDS", 5),
  /** Tracked tokens are sampled this often, for the price history odds are measured from. */
  historySeconds: num("HISTORY_SECONDS", 60),
  maxDeviation: num("MAX_SOURCE_DEVIATION", 0.1),
  /** How long a signed quote lasts. The program allows at most 60 seconds. */
  quoteSeconds: num("QUOTE_SECONDS", 45),
  /** How often each open call's caller is checked for trading its token, which voids the call. */
  voidCheckSeconds: num("VOID_CHECK_SECONDS", 300),
  /** Finished calls are closed, returning rent to the caller, this long after settling. */
  closeAfterSeconds: num("CLOSE_AFTER_DAYS", 7) * 86400,
  oddsRefreshSeconds: num("ODDS_REFRESH_DAYS", 7) * 86400,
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
  /** Practice, notifications and referrals: `pnpm accounts`. */
  accounts: {
    port: num("ACCOUNTS_PORT", 8789),
    host: str("ACCOUNTS_HOST", "127.0.0.1"),
    dbPath: str("ACCOUNTS_DB_PATH", "./accounts.db"),
    /** Where links in notifications point. */
    site: str("SITE_URL", "https://trywig.fun").replace(/\/$/, ""),
    /** Browsers' push services want a way to reach the sender. */
    contact: str("PUSH_CONTACT", "https://trywig.fun"),
    emailKey: process.env.RESEND_API_KEY || null,
    emailFrom: process.env.EMAIL_FROM || null,
  },
  jupiterApiKey: process.env.JUPITER_API_KEY || null,
};

/** A keypair from a file, or from the file's contents (a JSON byte array), as hosts keep secrets in variables. */
export function loadKeypair(path = str("KEEPER_KEYPAIR")): Keypair {
  const text = path.trim().startsWith("[") ? path : readFileSync(path, "utf8");
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(text)));
}

const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
/** The most mainnet allows, in basis points of the vault: 1% per call, 3% per token per day. Devnet may allow more, for testing. */
export const MAINNET_MAX_PAYOUT_BPS = 100;
export const MAINNET_MAX_TOKEN_DAILY_BPS = 300;

/** Refuses payout limits above mainnet's on mainnet. */
export function checkPayoutLimits(genesisHash: string, l: { maxPayoutBps: number; maxTokenDailyBps: number }) {
  if (genesisHash !== MAINNET_GENESIS) return;
  if (l.maxPayoutBps > MAINNET_MAX_PAYOUT_BPS)
    throw new Error(`One call may pay ${l.maxPayoutBps / 100}% of the vault, but mainnet allows at most ${MAINNET_MAX_PAYOUT_BPS / 100}%. Set MAX_PAYOUT_PCT=1 and run setup.`);
  if (l.maxTokenDailyBps > MAINNET_MAX_TOKEN_DAILY_BPS)
    throw new Error(`One token may pay ${l.maxTokenDailyBps / 100}% of the vault a day, but mainnet allows at most ${MAINNET_MAX_TOKEN_DAILY_BPS / 100}%. Set MAX_TOKEN_DAILY_PCT=3 and run setup.`);
}
export async function assertPayoutLimits(connection: { getGenesisHash(): Promise<string> }, l: { maxPayoutBps: number; maxTokenDailyBps: number }) {
  checkPayoutLimits(await connection.getGenesisHash(), l);
}

/** The MVP must never touch mainnet with a signer. */
export async function assertNotMainnet(connection: { getGenesisHash(): Promise<string> }) {
  if ((await connection.getGenesisHash()) === MAINNET_GENESIS) {
    throw new Error("RPC_URL points at mainnet. This build only runs on devnet or localnet.");
  }
}
