import { Connection } from "@solana/web3.js";
import { Chain } from "./chain";
import { assertNotMainnet, config, loadKeypair } from "./config";
import { LiveMarket } from "./market";
import { serveApi } from "./api";
import { pacedFetch } from "./http";
import { HoldingStore } from "./holdings";
import { Keeper } from "./keeper";
import { TokenStore } from "./tokens";
import { SampleStore } from "./twap";
import { VolumeStore } from "./volume";

const connection = new Connection(config.rpcUrl, { commitment: "confirmed", fetch: pacedFetch(config.rpcPerSecond) as typeof fetch, disableRetryOnRateLimit: true });
await assertNotMainnet(connection);
const chain = new Chain(connection, loadKeypair());
const onChain = await chain.config();
if (!onChain.keeper.equals(chain.signer.publicKey)) {
  throw new Error(`Config expects keeper ${onChain.keeper}, but KEEPER_KEYPAIR is ${chain.signer.publicKey}`);
}
const tokens = new TokenStore(config.dbPath);
const volume = new VolumeStore(config.dbPath);
console.log(`Keeper ${chain.signer.publicKey} on ${config.rpcUrl}`);
const keeper = new Keeper(chain, new SampleStore(config.dbPath), new HoldingStore(config.dbPath), new LiveMarket(tokens, config), tokens, volume, config);
serveApi(tokens, volume, keeper, config.apiPort, config.apiHost);
await keeper.run();
