// Setup after a deploy or upgrade. Safe to re-run: creates the on-chain config, the $WIG boost pot, and a test $WIG mint if none is given.
import { Connection, PublicKey } from "@solana/web3.js";
import { createMint, getOrCreateAssociatedTokenAccount, mintTo } from "@solana/spl-token";
import { pda } from "@wig/client";
import { Chain } from "./chain";
import { assertNotMainnet, config, loadKeypair } from "./config";

const connection = new Connection(config.rpcUrl, "confirmed");
await assertNotMainnet(connection);
const admin = loadKeypair(process.env.ADMIN_KEYPAIR || undefined);
const keeper = loadKeypair().publicKey;
const chain = new Chain(connection, admin);

if (await connection.getAccountInfo(pda.config())) {
  console.log("Config already exists.");
} else {
  let wigMint: PublicKey;
  if (process.env.WIG_MINT) wigMint = new PublicKey(process.env.WIG_MINT);
  else {
    wigMint = await createMint(connection, admin, admin.publicKey, null, 6);
    const ata = await getOrCreateAssociatedTokenAccount(connection, admin, wigMint, admin.publicKey);
    await mintTo(connection, admin, wigMint, ata.address, admin, 1_000_000_000n * 1_000_000n);
    console.log(`Created test $WIG mint ${wigMint}; 1B minted to the admin.`);
  }
  await chain.send(await chain.ix.initConfig(admin.publicKey, keeper, wigMint));
}
if (await connection.getAccountInfo(pda.boostWig())) console.log("Boost pot already set up.");
else {
  const { wigMint } = await chain.config();
  const { owner } = (await connection.getAccountInfo(wigMint))!;
  await chain.send(await chain.ix.initBoost(admin.publicKey, wigMint, owner));
  console.log("Created the $WIG boost pot.");
}
const c = await chain.config();
console.log(`admin ${c.admin}\nkeeper ${c.keeper}\n$WIG mint ${c.wigMint}\nboost cap ${Number(c.maxBoostPerEpoch) / 1e9} SOL per wallet per epoch\nboost pot ${pda.boostWig()}`);
