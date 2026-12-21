import { Connection } from "@solana/web3.js";
import { Chain } from "./chain";
import { assertNotMainnet, config, loadKeypair } from "./config";
import { pumpSource, readFeed } from "./feed";
import { retryFetch } from "./http";
import { Keeper } from "./keeper";
import { PumpReader } from "./pump";
import { SampleStore } from "./twap";

const connection = new Connection(config.rpcUrl, { commitment: "confirmed", fetch: retryFetch as typeof fetch });
await assertNotMainnet(connection);
const chain = new Chain(connection, loadKeypair());
const onChain = await chain.config();
if (!onChain.keeper.equals(chain.signer.publicKey)) {
  throw new Error(`Config expects keeper ${onChain.keeper}, but KEEPER_KEYPAIR is ${chain.signer.publicKey}`);
}
const pump = pumpSource(new PumpReader(new Connection(config.priceRpcUrl, { fetch: retryFetch as typeof fetch })));
const readPrices = (mints: string[]) => readFeed(mints, [pump], config.maxDeviation);
console.log(`Keeper ${chain.signer.publicKey} on ${config.rpcUrl}`);
await new Keeper(chain, new SampleStore(config.dbPath), readPrices, config).run();
