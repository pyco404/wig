import { cached, getJson, isMint, keeperFetch } from "@/lib/server";
import type { Category, Launchpad, Token } from "@/lib/types";

type JupiterToken = {
  id: string; symbol: string; name: string; icon?: string; usdPrice?: number; liquidity?: number;
  firstPool?: { createdAt: string }; stats24h?: { priceChange?: number; buyVolume?: number; sellVolume?: number };
  stats1h?: { buyVolume?: number; sellVolume?: number }; mcap?: number; fdv?: number;
  circSupply?: number; audit?: { mintAuthorityDisabled?: boolean };
};

type KeeperToken = {
  mint: string; liquidity_usd: number | null; category: Category; launchpad: Launchpad | null; quote_asset: Token["quote"];
};
/** Must match the keeper's CALL_MIN_LIQUIDITY_USD, which decides what can be called. This only decides what's listed. */
const FLOOR = Number(process.env.MIN_LIQUIDITY_USD || 20000);
/** Must match the keeper's MIN_MARKET_CAP_USD: calls need tokens worth this much (price × supply). Majors are exempt. */
const MIN_MCAP = Number(process.env.MIN_MARKET_CAP_USD || 100000);
const worth = (t: Pick<Token, "mcap">) => (t.mcap ?? Infinity) >= MIN_MCAP;
/** New launches are up to 15 days old, as the keeper counts them. Used when it can't be reached; the app sorts by age too. */
const NEW_SECONDS = 15 * 86400;

/** Must match the keeper's MAX_MCAP_TO_LIQUIDITY. */
const MAX_MCAP_TO_LIQUIDITY = 500;
/** Why a token's market cap can't be trusted, or null. Must match the keeper's `suspect`; the keeper logs the ones it leaves out. */
function suspect(t: JupiterToken): string | null {
  if (!t.circSupply || t.mcap === undefined) return "market cap from unverified supply: no circulating supply";
  if (t.audit?.mintAuthorityDisabled !== true) return "market cap from unverified supply: more can still be minted";
  const liquidity = t.liquidity ?? 0;
  if (liquidity > 0 && t.mcap / liquidity > MAX_MCAP_TO_LIQUIDITY) return `market cap ${Math.round(t.mcap / liquidity)}x its liquidity`;
  return null;
}

/** What the keeper measured. Empty when it can't be reached, so the list still works. */
const measured = () =>
  cached("keeper-tokens", 15, async () => {
    const res = await keeperFetch("/tokens", { signal: AbortSignal.timeout(3000) }).catch(() => null);
    return new Map(res?.ok ? ((await res.json()) as KeeperToken[]).map((t) => [t.mint, t]) : []);
  });

/** Token details from Jupiter for up to 100 mints, with the keeper's liquidity. */
export async function GET(req: Request) {
  const mints = [...new Set((new URL(req.url).searchParams.get("mints") ?? "").split(",").filter(isMint))].sort().slice(0, 100);
  if (!mints.length) return Response.json([]);
  try {
    const tokens = await cached(`tokens:${mints}`, 20, async () => {
      const key = process.env.JUPITER_API_KEY;
      const rows = await getJson<JupiterToken[]>(
        `https://api.jup.ag/tokens/v2/search?query=${mints.join(",")}`, key ? { "x-api-key": key } : {},
      );
      return rows.filter((t) => mints.includes(t.id)).map((t): Token & { suspect: string | null } => ({
        suspect: suspect(t),
        mint: t.id, symbol: t.symbol, name: t.name, icon: t.icon ?? null, price: t.usdPrice ?? null,
        liquidity: t.liquidity ?? null, change24h: t.stats24h?.priceChange ?? null,
        createdAt: t.firstPool ? Date.parse(t.firstPool.createdAt) / 1000 : null,
        liquid: (t.liquidity ?? 0) >= FLOOR && worth({ mcap: t.mcap ?? t.fdv ?? null }),
        category: t.firstPool && Date.now() - Date.parse(t.firstPool.createdAt) > NEW_SECONDS * 1000 ? "established" : "new",
        volume24h: (t.stats24h?.buyVolume ?? 0) + (t.stats24h?.sellVolume ?? 0),
        volume1h: (t.stats1h?.buyVolume ?? 0) + (t.stats1h?.sellVolume ?? 0),
        mcap: t.mcap ?? t.fdv ?? null,
        launchpad: null, quote: null,
      }));
    });
    const keeper = await measured();
    return Response.json(tokens.map(({ suspect: doubt, ...t }): Token => {
      const k = keeper.get(t.mint);
      // A market cap that can't be trusted (unverified supply, or far more than the token's liquidity) keeps the token
      // out of the lists, as if it were too thin. Majors aren't checked. The keeper logs these for review.
      if (doubt && k?.category !== "majors") {
        console.warn(`hidden $${t.symbol} ${t.mint}: ${doubt}`);
        return { ...t, liquid: false };
      }
      if (!k) return t;
      return { ...t, category: k.category, launchpad: k.launchpad, quote: k.quote_asset, liquidity: k.liquidity_usd ?? t.liquidity,
        liquid: k.category === "majors" || ((k.liquidity_usd ?? 0) >= FLOOR && worth(t)) };
    }));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}
