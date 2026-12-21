import { config } from "./config";
import { retryFetch } from "./http";

const BASE = "https://api.jup.ag";
export const WSOL = "So11111111111111111111111111111111111111112";

export type JupiterToken = {
  id: string;
  symbol: string;
  decimals: number;
  launchpad?: string;
  graduatedPool?: string;
  liquidity?: number;
  usdPrice?: number;
  firstPool?: { createdAt: string };
  stats1h?: { buyVolume?: number; sellVolume?: number };
};

// Without a key Jupiter allows about one request every two seconds, so calls wait their turn.
const SPACING_MS = config.jupiterApiKey ? 200 : 2100;
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const result = queue.then(run);
  queue = result.then(
    () => new Promise((r) => setTimeout(r, SPACING_MS)),
    () => new Promise((r) => setTimeout(r, SPACING_MS)),
  );
  return result;
}

const get = <T>(path: string): Promise<T> => inTurn(() => request<T>(path));

async function request<T>(path: string): Promise<T> {
  const headers: Record<string, string> = config.jupiterApiKey ? { "x-api-key": config.jupiterApiKey } : {};
  const res = await retryFetch(BASE + path, { headers });
  if (!res.ok) throw new Error(`Jupiter ${path.split("?")[0]}: HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

export const topTraded = () => get<JupiterToken[]>("/tokens/v2/toptraded/1h?limit=100");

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
