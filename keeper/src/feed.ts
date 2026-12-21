import type { PumpReader } from "./pump";
import { usdPrices, WSOL } from "./jupiter";
import { combine } from "./twap";

/** A source returns USD prices by mint. Add an oracle by adding one of these. */
export type PriceSource = { name: string; read(mints: string[], solUsd: number): Promise<Map<string, number>> };

export const pumpSource = (reader: PumpReader): PriceSource => ({
  name: "pump.fun",
  read: async (mints, solUsd) =>
    new Map([...(await reader.solPrices(mints))].map(([mint, sol]) => [mint, sol * solUsd])),
});

export type Feed = {
  solUsd: number;
  agreed: Map<string, number>;
  rejected: { mint: string; prices: (number | undefined)[] }[];
};
export type ReadPrices = (mints: string[]) => Promise<Feed>;

/** Reads Jupiter and every other source, and returns one agreed price per mint. */
export async function readFeed(mints: string[], others: PriceSource[], maxDeviation: number) {
  const jupiter = await usdPrices([WSOL, ...mints]);
  const solUsd = jupiter.get(WSOL);
  if (!solUsd) throw new Error("No SOL price");
  const rest = await Promise.all(others.map((s) => s.read(mints, solUsd)));
  const agreed = new Map<string, number>();
  const rejected: Feed["rejected"] = [];
  for (const mint of mints) {
    const prices = [jupiter.get(mint), ...rest.map((r) => r.get(mint))];
    const price = combine(prices, maxDeviation);
    if (price === null) rejected.push({ mint, prices });
    else agreed.set(mint, price);
  }
  return { solUsd, agreed, rejected, jupiter, others: rest };
}
