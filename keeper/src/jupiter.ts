import { config } from "./config";
import { pacedFetch } from "./http";

const BASE = "https://api.jup.ag";
export const WSOL = "So11111111111111111111111111111111111111112";

export type JupiterToken = {
  id: string;
  symbol: string;
  decimals: number;
  launchpad?: string;
  liquidity?: number;
  usdPrice?: number;
  firstPool?: { createdAt: string };
  stats1h?: { buyVolume?: number; sellVolume?: number };
  stats24h?: { buyVolume?: number; sellVolume?: number; priceChange?: number };
  /** Price × circulating supply. Jupiter leaves it out when it doesn't know the circulating supply. */
  mcap?: number;
  fdv?: number;
  circSupply?: number;
  audit?: { mintAuthorityDisabled?: boolean };
};

// Without a key Jupiter allows about one request every two seconds.
const paced = pacedFetch(config.jupiterApiKey ? 5 : 0.45);

async function get<T>(path: string): Promise<T> {
  const headers: Record<string, string> = config.jupiterApiKey ? { "x-api-key": config.jupiterApiKey } : {};
  const res = await paced(BASE + path, { headers });
  if (!res.ok) throw new Error(`Jupiter ${path.split("?")[0]}: HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

/** Token details by mint. */
export async function searchTokens(mints: string[]): Promise<JupiterToken[]> {
  const out: JupiterToken[] = [];
  for (let i = 0; i < mints.length; i += 100) {
    const batch = mints.slice(i, i + 100);
    out.push(...(await get<JupiterToken[]>(`/tokens/v2/search?query=${batch.join(",")}`)).filter((t) => batch.includes(t.id)));
  }
  return out;
}

/** Jupiter lists at most 100 tokens at a time, so this joins several of its rankings. */
export async function popularTokens(): Promise<JupiterToken[]> {
  const out = new Map<string, JupiterToken>();
  for (const list of ["toptraded/24h", "toptraded/6h", "toptraded/1h", "toptrending/24h", "toptrending/6h", "toptrending/1h", "toporganicscore/24h"]) {
    for (const t of await get<JupiterToken[]>(`/tokens/v2/${list}?limit=100`)) out.set(t.id, t);
  }
  return [...out.values()];
}

/** USD prices by mint. Mints without a price are left out. */
export async function usdPrices(mints: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (let i = 0; i < mints.length; i += 50) {
    const batch = await get<Record<string, { usdPrice?: number } | null>>(
      `/price/v3?ids=${mints.slice(i, i + 50).join(",")}`,
    );
    for (const [mint, p] of Object.entries(batch)) if (p?.usdPrice && p.usdPrice > 0) out.set(mint, p.usdPrice);
  }
  return out;
}
