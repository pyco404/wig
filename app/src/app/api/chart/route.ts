import { cached, getJson, isMint } from "@/lib/server";

const BASE = "https://api.geckoterminal.com/api/v2/networks/solana";
/** Candle size and count for each expiry: at least twice the round's length of history. */
const VIEWS: Record<string, [unit: string, aggregate: number, limit: number, ttl: number]> = {
  "900": ["minute", 1, 60, 30],
  "3600": ["minute", 1, 120, 30],
  "14400": ["minute", 5, 96, 60],
  "86400": ["minute", 15, 192, 120],
  "604800": ["hour", 1, 336, 300],
};

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const mint = q.get("mint") ?? "";
  const view = VIEWS[q.get("duration") ?? ""] ?? VIEWS["3600"];
  if (!isMint(mint)) return Response.json({ error: "Bad mint" }, { status: 400 });
  const [unit, aggregate, limit, ttl] = view;
  try {
    const points = await cached(`chart:${mint}:${unit}${aggregate}x${limit}`, ttl, async () => {
      const pool = await cached(`pool:${mint}`, 900, async () => {
        const r = await getJson<{ data: { attributes: { address: string } }[] }>(`${BASE}/tokens/${mint}/pools?page=1`);
        return r.data[0]?.attributes.address ?? null;
      });
      if (!pool) return [];
      const r = await getJson<{ data: { attributes: { ohlcv_list: number[][] } } }>(
        `${BASE}/pools/${pool}/ohlcv/${unit}?aggregate=${aggregate}&limit=${limit}&currency=usd&token=${mint}`,
      );
      return r.data.attributes.ohlcv_list.map(([t, , , , close]) => ({ t, p: close })).sort((a, b) => a.t - b.t);
    });
    return Response.json(points);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}
