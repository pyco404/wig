import { cached, getJson, isMint } from "@/lib/server";
import type { Token } from "@/lib/types";

type JupiterToken = {
  id: string; symbol: string; name: string; icon?: string; usdPrice?: number; liquidity?: number;
  firstPool?: { createdAt: string }; stats24h?: { priceChange?: number };
};

/** Token details from Jupiter for up to 100 mints. */
export async function GET(req: Request) {
  const mints = [...new Set((new URL(req.url).searchParams.get("mints") ?? "").split(",").filter(isMint))].sort().slice(0, 100);
  if (!mints.length) return Response.json([]);
  try {
    const tokens = await cached(`tokens:${mints}`, 20, async () => {
      const key = process.env.JUPITER_API_KEY;
      const rows = await getJson<JupiterToken[]>(
        `https://api.jup.ag/tokens/v2/search?query=${mints.join(",")}`, key ? { "x-api-key": key } : {},
      );
      return rows.filter((t) => mints.includes(t.id)).map((t): Token => ({
        mint: t.id, symbol: t.symbol, name: t.name, icon: t.icon ?? null, price: t.usdPrice ?? null,
        liquidity: t.liquidity ?? null, change24h: t.stats24h?.priceChange ?? null,
        createdAt: t.firstPool ? Date.parse(t.firstPool.createdAt) / 1000 : null,
      }));
    });
    return Response.json(tokens);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}
