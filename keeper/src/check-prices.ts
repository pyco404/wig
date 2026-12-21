// Prints what the keeper would list right now, and how far Jupiter is from each token's deepest pool.
import { config } from "./config";
import { divergence, vet } from "./feed";
import { poolPrices } from "./dexscreener";
import { topTraded, usdPrices, WSOL } from "./jupiter";
import { eligible } from "./listing";

const tokens = await topTraded();
const solUsd = (await usdPrices([WSOL])).get(WSOL)!;
const listed = eligible(tokens, solUsd, Date.now() / 1000, config).slice(0, 49);
const mints = listed.map((t) => t.id);
const [jupiter, pools] = await Promise.all([usdPrices(mints), poolPrices(mints)]);
const { agreed } = vet(mints, jupiter, pools, config.maxDeviation);
console.log(`${tokens.length} top traded, ${listed.length} pass the filter, ${agreed.size} priced; SOL $${solUsd.toFixed(2)}`);
for (const t of listed) {
  const d = divergence(jupiter.get(t.id), pools.get(t.id));
  console.log(
    `${agreed.has(t.id) ? "ok  " : "SKIP"} ${t.symbol.padEnd(14)} ${(t.launchpad ?? "-").padEnd(18)} ` +
      `$${(jupiter.get(t.id)?.toPrecision(5) ?? "-").padEnd(12)} divergence ${d === null ? "no price" : `${(d * 100).toFixed(2)}%`}`,
  );
}
