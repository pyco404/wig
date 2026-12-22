// GeckoTerminal's free API: 5-minute candles for any Solana pool, about 30 days back. It allows roughly 5 requests a
// minute, so this only fills in history the keeper hasn't sampled itself.
import { pacedFetch } from "./http";

const BASE = "https://api.geckoterminal.com/api/v2/networks/solana";
const paced = pacedFetch(1 / 12.5);
const headers = { accept: "application/json", "user-agent": "Mozilla/5.0 (keeper)" };

async function get<T>(path: string): Promise<T> {
  const res = await paced(BASE + path, { headers });
  if (!res.ok) throw new Error(`GeckoTerminal ${path.split("?")[0]}: HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

const topPool = new Map<string, string>([
  // Raydium SOL/USDC: what the odds table was measured on. Wrapped SOL's other top pools quote it against meme tokens.
  ["So11111111111111111111111111111111111111112", "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2"],
]);

/** GeckoTerminal's top pool for the token, as the backtest picked it. Sorting by reserves instead can pick a pool that rarely trades. */
async function poolOf(mint: string): Promise<string | null> {
  if (!topPool.has(mint)) {
    const { data } = await get<{ data: { relationships: { top_pools: { data: { id: string }[] } } } }>(`/tokens/${mint}?include=top_pools`);
    const best = data.relationships.top_pools.data[0]?.id;
    if (!best) return null;
    topPool.set(mint, best.replace(/^solana_/, ""));
  }
  return topPool.get(mint)!;
}

/** 5-minute TWAPs (mean of open, high, low and close) of the token in USD, between `from` and `to`. */
export async function geckoBars(mint: string, from: number, to: number): Promise<{ ts: number; price: number }[]> {
  const pool = await poolOf(mint);
  if (!pool) return [];
  const out: { ts: number; price: number }[] = [];
  for (let before = to; before > from; ) {
    type Ohlcv = { data?: { attributes: { ohlcv_list: number[][] } } };
    const d = await get<Ohlcv>(`/pools/${pool}/ohlcv/minute?aggregate=5&limit=1000&before_timestamp=${before}&currency=usd&token=${mint}`);
    const list = d.data?.attributes.ohlcv_list ?? [];
    // A candle is stamped with its start; the bar it makes ends 5 minutes later.
    for (const [t, o, h, l, c] of list) if (t >= from) out.push({ ts: t + 300, price: (o + h + l + c) / 4 });
    if (list.length < 1000) break;
    before = Math.min(...list.map((x) => x[0]));
  }
  return out;
}
