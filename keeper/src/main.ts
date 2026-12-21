import { Connection } from "@solana/web3.js";
import { Chain } from "./chain";
import { assertNotMainnet, config, loadKeypair } from "./config";
import { readFeed } from "./feed";
import { pacedFetch } from "./http";
import { HoldingStore } from "./holdings";
import { Keeper } from "./keeper";
import { SampleStore } from "./twap";

const connection = new Connection(config.rpcUrl, { commitment: "confirmed", fetch: pacedFetch(config.rpcPerSecond) as typeof fetch, disableRetryOnRateLimit: true });
await assertNotMainnet(connection);
const chain = new Chain(connection, loadKeypair());
const onChain = await chain.config();
if (!onChain.keeper.equals(chain.signer.publicKey)) {
  throw new Error(`Config expects keeper ${onChain.keeper}, but KEEPER_KEYPAIR is ${chain.signer.publicKey}`);
}
const readPrices = (mints: string[]) => readFeed(mints, config.maxDeviation);
console.log(`Keeper ${chain.signer.publicKey} on ${config.rpcUrl}`);
await new Keeper(chain, new SampleStore(config.dbPath), new HoldingStore(config.dbPath), readPrices, config).run();
