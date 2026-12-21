// Prints what the keeper would list right now: launchpad, quote asset, USD liquidity, and how well the price
// sources agree. `pnpm prices <mint> ...` checks those tokens instead, whether or not they pass the filter.
import { config } from "./config";
import { curveUsd, findCurves } from "./curves";
import { pools } from "./dexscreener";
import { divergence, sources } from "./feed";
import { searchTokens, usdPrices } from "./jupiter";
import { bySlug } from "./launchpads";
import { pythPrices } from "./majors";
import { mintInfo } from "./mainnet";
import { LiveMarket } from "./market";
import { TokenStore } from "./tokens";

const chosen = process.argv.slice(2).filter((a) => a !== "--");
const store = new TokenStore(":memory:");
const market = new LiveMarket(store, config);
if (chosen.length) await market.survey(await searchTokens(chosen), "new");
else {
  const { new: fresh, established } = await market.candidates();
  await market.learn([]);
  store.setListed([...market.majors, ...fresh.slice(0, config.newTokens), ...established.slice(0, config.establishedTokens)]);
}
const order = { majors: 0, new: 1, established: 2 };
const shown = [...store.all().values()].filter((r) => chosen.length || r.listed).sort((a, b) => order[a.category] - order[b.category]);
const mints = shown.map((r) => r.mint);
const onCurve = shown.filter((r) => r.curve);
const [jupiter, pairs, curves, info, pyth, tokens] = [
  await usdPrices([...new Set([...mints, ...onCurve.map((r) => r.quoteMint!)])]), await pools(mints),
  await findCurves(onCurve.map((r) => r.mint)), await mintInfo(onCurve.flatMap((r) => [r.mint, r.quoteMint!])),
  await pythPrices(mints), await searchTokens(mints),
];
const pool = new Map([...pairs].map(([m, p]) => [m, Number(p[0].priceUsd)]));
const curve = new Map(onCurve.flatMap(({ mint, quoteMint }) => {
  const usd = jupiter.get(quoteMint!);
  return usd ? [[mint, curveUsd(curves.get(mint)!.curve, info.get(mint)!, info.get(quoteMint!)!, usd)] as const] : [];
}));

const money = (n: number | null | undefined) => (n ? `$${n.toPrecision(4)}` : "-");
console.table(shown.map((r) => {
  const { price, reference } = sources(r.mint, { pyth, jupiter, pools: pool, curves: curve });
  const d = divergence(price?.usd, reference);
  return {
    token: tokens.find((t) => t.id === r.mint)!.symbol, category: r.category, launchpad: r.launchpad ? `${bySlug(r.launchpad).name} (${r.via})` : "-", "paired with": r.quoteSymbol,
    stage: r.curve ? "curve" : "pool", liquidity: r.category === "majors" || r.liquidityUsd === null ? "-" : `$${Math.round(r.liquidityUsd).toLocaleString("en-US")}`,
    Pyth: money(pyth.get(r.mint)), Jupiter: money(jupiter.get(r.mint)), curve: money(curve.get(r.mint)), DexScreener: money(pool.get(r.mint)), "price from": price?.source ?? "-",
    apart: d === null ? "-" : `${(d * 100).toFixed(1)}%`, verdict: d === null ? "no 2nd source" : d <= config.maxDeviation ? "ok" : "SKIP",
  };
}));
