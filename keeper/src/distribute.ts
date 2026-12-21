// Runs the distribution wallet: swaps creator fees to $WIG once per epoch and fills the boost pot.
// Separate from the keeper so the wallet's key can live on another machine. `--now` runs once and exits.
import { Connection } from "@solana/web3.js";
import { Chain } from "./chain";
import { assertNotMainnet, config, loadKeypair } from "./config";
import { Distributor } from "./distributor";
import { pacedFetch } from "./http";
import { JupiterSwapper, TestSwapper } from "./swap";

const connection = new Connection(config.rpcUrl, { commitment: "confirmed", fetch: pacedFetch(config.rpcPerSecond) as typeof fetch, disableRetryOnRateLimit: true });
await assertNotMainnet(connection);
const wallet = loadKeypair(process.env.DISTRIBUTION_KEYPAIR || "../keys/distribution-keypair.json");
const chain = new Chain(connection, wallet);
const { wigMint, wigDecimals } = await chain.config();
const wig = { mint: wigMint, decimals: wigDecimals, tokenProgram: (await connection.getAccountInfo(wigMint))!.owner };

const mode = process.env.SWAP_MODE || "test";
if (mode !== "test" && mode !== "jupiter") throw new Error("SWAP_MODE must be test or jupiter");
if (mode === "jupiter") throw new Error("Jupiter only has mainnet liquidity, and this build doesn't run on mainnet. Use SWAP_MODE=test.");
const swapper =
  mode === "test"
    ? new TestSwapper(connection, wallet, loadKeypair(process.env.TEST_DEALER_KEYPAIR || "../keys/deployer-keypair.json"), wig,
        async () => BigInt((await chain.config()).wigPrice.toString()))
    : new JupiterSwapper(connection, wallet, wig, config.jupiterApiKey);

const distributor = new Distributor(chain, swapper, wig, config.distribution);
console.log(`Distribution wallet ${wallet.publicKey}, ${mode} swaps, ${config.distribution.chunks} chunks`);
if (process.argv.includes("--now")) await distributor.runOnce(2);
else await distributor.run();
