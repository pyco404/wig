// Setup after a deploy or upgrade. Safe to re-run: creates the on-chain config, the $WIG boost pot, and a test $WIG mint if none is given.
import { existsSync } from "node:fs";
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
  // Older configs have no move caps or boost tiers. Does nothing to a current one.
  await chain.send(await chain.ix.upgradeConfig(admin.publicKey));
  console.log("Config already exists, and is up to date.");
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
const wallet = process.env.DISTRIBUTION_KEYPAIR || "../keys/distribution-keypair.json";
if ((await chain.config()).distributor.equals(PublicKey.default) && existsSync(wallet)) {
  // Also turns the 1% win fee on after upgrading from a version without it. Later changes to the fee are left alone.
  const distributor = loadKeypair(wallet).publicKey;
  await chain.send(await chain.ix.updateConfig(admin.publicKey, { distributor, winFeeBps: 100 }));
  console.log(`Set the win fee to 1%, collected by ${distributor}.`);
}
const c = await chain.config();
console.log(`admin ${c.admin}\nkeeper ${c.keeper}\n$WIG mint ${c.wigMint}\nboost cap ${Number(c.maxBoostPerEpoch) / 1e9} SOL per wallet per epoch, and ${c.maxBoostRatioBps / 100}% of each win\nwin fee ${c.winFeeBps / 100}% of winnings\nbiggest win at +${c.maxMoveBps.map((b) => b / 100).join(", ")}%\nboost ${c.boostTiers.map((t) => `${t.multiplierPct / 100}x from ${t.minBps / 100}% of all $WIG`).join(", ")}\ndistribution wallet ${c.distributor.equals(PublicKey.default) ? "not set" : c.distributor}\nboost pot ${pda.boostWig()}`);
