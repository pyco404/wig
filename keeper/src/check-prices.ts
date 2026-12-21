// Prints what the keeper would list right now, and how closely its two price sources agree.
import { Connection } from "@solana/web3.js";
import { config } from "./config";
import { pumpSource, readFeed } from "./feed";
import { retryFetch } from "./http";
import { topTraded } from "./jupiter";
import { eligible } from "./listing";
import { PumpReader } from "./pump";

const reader = new PumpReader(new Connection(config.priceRpcUrl, { fetch: retryFetch as typeof fetch }));
const tokens = (await topTraded()).filter((t) => t.launchpad === "pump.fun").slice(0, 49);
const feed = await readFeed(tokens.map((t) => t.id), [pumpSource(reader)], config.maxDeviation);
const listed = eligible(tokens, feed.solUsd, Date.now() / 1000, config);
console.log(`${tokens.length} busiest pump.fun tokens, ${listed.length} pass the filter; SOL $${feed.solUsd.toFixed(2)}`);
for (const t of listed) {
  const [a, b] = [feed.jupiter.get(t.id), feed.others[0].get(t.id)];
  const diff = a && b ? `${((b / a - 1) * 100).toFixed(2)}%` : "no pump.fun SOL price";
  const usable = feed.agreed.has(t.id) ? "ok  " : "SKIP";
  console.log(`${usable} ${t.symbol.padEnd(14)} jupiter ${(a?.toPrecision(5) ?? "-").padEnd(12)} pump.fun diff ${diff}`);
}
