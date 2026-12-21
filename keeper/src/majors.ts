import { PublicKey } from "@solana/web3.js";
import { WSOL } from "./jupiter";
import { type Account, accounts } from "./mainnet";

const RECEIVER = "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ";
const PUSH_ORACLE = new PublicKey("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");

/** Pyth's USD feeds. Its feeds for the wrapped tokens themselves aren't kept up to date on Solana. */
const FEEDS = {
  SOL: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
  BTC: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
  ETH: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
};
export const MAJORS: Record<string, keyof typeof FEEDS> = {
  [WSOL]: "SOL",
  "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh": "BTC", // wBTC
  cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij: "BTC", // cbBTC
  "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs": "ETH", // wETH
};

/** Pyth rewrites these accounts at least once a minute. */
const MAX_AGE = 120;
/** Pyth's own uncertainty, relative to the price. */
const MAX_CONFIDENCE = 0.01;

/** The price in a Pyth update account, or null if it isn't the right feed, is old, or is too uncertain. */
export function readPyth({ owner, data: d }: Account, feed: string, now: number): number | null {
  // Byte 40 is the verification level: 1 means a full set of guardian signatures.
  if (owner !== RECEIVER || d.length < 101 || d[40] !== 1 || d.subarray(41, 73).toString("hex") !== feed) return null;
  const price = Number(d.readBigInt64LE(73));
  if (!(price > 0) || Number(d.readBigUInt64LE(81)) / price > MAX_CONFIDENCE) return null;
  if (Math.abs(now - Number(d.readBigInt64LE(93))) > MAX_AGE) return null;
  return price * 10 ** d.readInt32LE(89);
}

const account = (feed: string) =>
  PublicKey.findProgramAddressSync([Buffer.from([0, 0]), Buffer.from(feed, "hex")], PUSH_ORACLE)[0].toBase58();

/** Pyth prices for the majors among `mints`, read from its accounts on mainnet. */
export async function pythPrices(mints: string[]): Promise<Map<string, number>> {
  const feeds = [...new Set(mints.flatMap((m) => (MAJORS[m] ? [FEEDS[MAJORS[m]]] : [])))];
  if (!feeds.length) return new Map();
  const states = await accounts(feeds.map(account));
  const now = Date.now() / 1000;
  const byFeed = new Map(feeds.map((f, i) => [f, states[i] && readPyth(states[i], f, now)]));
  return new Map(mints.flatMap((m) => {
    const price = MAJORS[m] && byFeed.get(FEEDS[MAJORS[m]]);
    return price ? [[m, price] as const] : [];
  }));
}
