import { config } from "./config";
import { pacedFetch } from "./http";

/** Read-only mainnet access: tokens, curves and pools live there. No signer ever touches this. */
const paced = pacedFetch(config.mainnetPerSecond);

export type Account = { owner: string; data: Buffer };
type Raw = { owner: string; data: [string, string] };
const decode = (a: Raw): Account => ({ owner: a.owner, data: Buffer.from(a.data[0], "base64") });

export async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await paced(config.mainnetRpcUrl, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`Mainnet ${method}: HTTP ${res.status}`);
  const body = (await res.json()) as { result: T; error?: { message: string } };
  if (body.error) throw new Error(`Mainnet ${method}: ${body.error.message}`);
  return body.result;
}

export async function accounts(keys: string[]): Promise<(Account | null)[]> {
  const out: (Account | null)[] = [];
  for (let i = 0; i < keys.length; i += 100) {
    const { value } = await rpc<{ value: (Raw | null)[] }>("getMultipleAccounts", [keys.slice(i, i + 100), { encoding: "base64" }]);
    out.push(...value.map((a) => a && decode(a)));
  }
  return out;
}

/** Accounts of `program` with this size and `key` at `offset`. */
export async function accountsWith(program: string, dataSize: number, offset: number, key: string) {
  const rows = await rpc<{ pubkey: string; account: Raw }[]>("getProgramAccounts", [
    program, { encoding: "base64", filters: [{ dataSize }, { memcmp: { offset, bytes: key } }] },
  ]);
  return rows.map((r) => ({ address: r.pubkey, account: decode(r.account) }));
}

export type MintInfo = { decimals: number; multiplier: number; canMint: boolean; canFreeze: boolean };
type ParsedMint = {
  data: { parsed?: { info: { decimals: number; mintAuthority?: string | null; freezeAuthority?: string | null; extensions?: { extension: string; state: Record<string, unknown> }[] } } };
};

/**
 * Decimals, and the display multiplier xStocks and PreStocks use for splits and dividends. Prices from Jupiter
 * and DexScreener are per displayed unit, so raw reserves have to be scaled by it.
 */
export function readMint(info: NonNullable<ParsedMint["data"]["parsed"]>["info"], now: number): MintInfo {
  const s = info.extensions?.find((e) => e.extension === "scaledUiAmountConfig")?.state;
  const current = s && (now >= Number(s.newMultiplierEffectiveTimestamp) ? s.newMultiplier : s.multiplier);
  return { decimals: info.decimals, multiplier: s ? Number(current) : 1, canMint: !!info.mintAuthority, canFreeze: !!info.freezeAuthority };
}

const mintCache = new Map<string, { at: number; info: MintInfo }>();
/** Cached for ten minutes: multipliers change on dividends and splits. */
export async function mintInfo(mints: string[]): Promise<Map<string, MintInfo>> {
  const now = Date.now();
  const stale = [...new Set(mints)].filter((m) => now - (mintCache.get(m)?.at ?? 0) > 600_000);
  for (let i = 0; i < stale.length; i += 100) {
    const batch = stale.slice(i, i + 100);
    const { value } = await rpc<{ value: (ParsedMint | null)[] }>("getMultipleAccounts", [batch, { encoding: "jsonParsed" }]);
    value.forEach((a, j) => {
      const info = a?.data.parsed?.info;
      if (info) mintCache.set(batch[j], { at: now, info: readMint(info, now / 1000) });
    });
  }
  return new Map(mints.flatMap((m) => (mintCache.has(m) ? [[m, mintCache.get(m)!.info] as const] : [])));
}

/**
 * Whether `program` took part in the transaction that created `mint`. Null when the mint's history is too long
 * to walk back to its start.
 */
export async function createdThrough(mint: string, program: string, maxPages = 4): Promise<boolean | null> {
  let before: string | undefined;
  let first: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const rows = await rpc<{ signature: string; err: unknown }[]>("getSignaturesForAddress", [mint, { limit: 1000, ...(before && { before }) }]);
    first = rows.findLast((r) => !r.err)?.signature ?? first;
    before = rows.at(-1)?.signature;
    if (rows.length === 1000) continue;
    if (!first) return null;
    const tx = await rpc<{ transaction: { message: { accountKeys: { pubkey: string }[] } } } | null>("getTransaction", [
      first, { encoding: "jsonParsed", maxSupportedTransactionVersion: 1 },
    ]);
    return tx && tx.transaction.message.accountKeys.some((k) => k.pubkey === program);
  }
  return null;
}

/** All of a token there is, in whole tokens. */
export async function supply(mint: string): Promise<number> {
  const { value } = await rpc<{ value: { amount: string; decimals: number } }>("getTokenSupply", [mint]);
  return Number(value.amount) / 10 ** value.decimals;
}

