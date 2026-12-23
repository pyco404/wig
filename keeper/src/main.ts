import { Connection } from "@solana/web3.js";
import { serveApi } from "./api";
import { TreasuryLog } from "./treasury";
import { Chain } from "./chain";
import { assertNotMainnet, assertPayoutLimits, config, loadKeypair } from "./config";
import { geckoBars } from "./gecko";
import { PriceHistory } from "./history";
import { HoldingStore } from "./holdings";
import { pacedFetch } from "./http";
import { Keeper } from "./keeper";
import { LiveMarket } from "./market";
import { OddsStore } from "./odds-store";
import { seedIfEmpty } from "./odds-seed";
import { FundingFlags, RpcHolders, RpcTradeHistory } from "./screen";
import { TokenStore } from "./tokens";
import { SampleStore } from "./twap";

const connection = new Connection(config.rpcUrl, { commitment: "confirmed", fetch: pacedFetch(config.rpcPerSecond) as typeof fetch, disableRetryOnRateLimit: true });
await assertNotMainnet(connection);
const chain = new Chain(connection, loadKeypair());
// Refuses to run against a vault allowed to pay more than mainnet's limits on mainnet.
await assertPayoutLimits(connection, (await chain.house()).params);
const onChain = await chain.config();
if (!onChain.keeper.equals(chain.signer.publicKey)) {
  throw new Error(`Config expects keeper ${onChain.keeper}, but KEEPER_KEYPAIR is ${chain.signer.publicKey}`);
}
const tokens = new TokenStore(config.dbPath);
const samples = new SampleStore(config.dbPath);
const odds = new OddsStore(config.dbPath);
const seeded = seedIfEmpty(odds, Math.floor(Date.now() / 1000));
if (seeded) console.log(`Built the first odds table from ${seeded} outcomes in backtest/outcomes.csv.gz`);
if (!odds.table()) console.log("No odds table yet, so no quotes: run `pnpm seed-odds` once.");
const funding = new FundingFlags(config.dbPath, (user) => chain.firstFunder(user));
const keeper = new Keeper({
  chain, samples, tokens, odds, funding,
  holdings: new HoldingStore(config.dbPath),
  market: new LiveMarket(tokens, config),
  history: new PriceHistory(config.dbPath, samples, geckoBars),
  holders: new RpcHolders(config.dbPath),
  // Swap in an indexer for mainnet: the RPC scan reads every transaction of the wallet.
  trades: new RpcTradeHistory(),
}, config);
console.log(`Keeper ${chain.signer.publicKey} on ${config.rpcUrl}`);
if (!["127.0.0.1", "localhost", "::1"].includes(config.apiHost) && !config.apiToken)
  throw new Error(`API_HOST is ${config.apiHost}: set KEEPER_API_TOKEN so only the app can use the API.`);
const treasury = new TreasuryLog(config.dbPath);
serveApi({ tokens, odds, funding, chain, keeper, treasury }, config.apiPort, config.apiHost, config.apiToken);
// The public record of treasury moves: every one is signed by the admin, so the admin's transactions are read.
void keeper.every(60, "treasury", async () => {
  const found = await treasury.sync(chain, (await chain.config()).admin);
  if (found) console.log(`${new Date().toISOString()} ${found} new treasury move${found === 1 ? "" : "s"}`);
});
await keeper.run();
