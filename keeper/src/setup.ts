// Setup after a deploy or upgrade. Safe to re-run: creates the on-chain config, the vault and the $WIG boost pot, sets
// the payout limits from MAX_PAYOUT_PCT and MAX_TOKEN_DAILY_PCT, tops the vault up to VAULT_SOL, and closes accounts left from rounds. Creates a test $WIG mint if none is given.
import { existsSync } from "node:fs";
import { utils } from "@coral-xyz/anchor";
import { Connection, PublicKey } from "@solana/web3.js";
import { createMint, getOrCreateAssociatedTokenAccount, mintTo } from "@solana/spl-token";
import { pda, PROGRAM_ID } from "@wig/client";
import { Chain } from "./chain";
import { assertNotMainnet, assertPayoutLimits, config, loadKeypair } from "./config";

const connection = new Connection(config.rpcUrl, "confirmed");
await assertNotMainnet(connection);
const admin = loadKeypair(process.env.ADMIN_KEYPAIR || undefined);
const keeper = loadKeypair().publicKey;
const chain = new Chain(connection, admin);
const me = admin.publicKey;

if (await connection.getAccountInfo(pda.config())) console.log("Config already exists.");
else {
  let wigMint: PublicKey;
  if (process.env.WIG_MINT) wigMint = new PublicKey(process.env.WIG_MINT);
  else {
    wigMint = await createMint(connection, admin, me, null, 6);
    const ata = await getOrCreateAssociatedTokenAccount(connection, admin, wigMint, me);
    await mintTo(connection, admin, wigMint, ata.address, admin, 1_000_000_000n * 1_000_000n);
    console.log(`Created test $WIG mint ${wigMint}; 1B minted to the admin.`);
  }
  await chain.send(await chain.ix.initConfig(me, keeper, wigMint));
}
if (await connection.getAccountInfo(pda.boostWig())) console.log("Boost pot already set up.");
else {
  const { wigMint } = await chain.config();
  const { owner } = (await connection.getAccountInfo(wigMint))!;
  await chain.send(await chain.ix.initBoost(me, wigMint, owner));
  console.log("Created the $WIG boost pot.");
}
const wallet = process.env.DISTRIBUTION_KEYPAIR || "../keys/distribution-keypair.json";
if ((await chain.config()).distributor.equals(PublicKey.default) && existsSync(wallet)) {
  const distributor = loadKeypair(wallet).publicKey;
  await chain.send(await chain.ix.updateConfig(me, { distributor }));
  console.log(`Distribution wallet set to ${distributor}.`);
}

if (await connection.getAccountInfo(pda.house())) console.log("Vault already exists.");
else {
  await chain.send(await chain.ix.initHouse(me));
  console.log("Created the vault.");
}
// Payout limits: MAX_PAYOUT_PCT of the vault per call, MAX_TOKEN_DAILY_PCT per token per day. Open calls on one token
// must be allowed at least as much as one call.
{
  const payoutBps = Math.round(config.maxPayoutPct * 100), dailyBps = Math.round(config.maxTokenDailyPct * 100);
  await assertPayoutLimits(connection, { maxPayoutBps: payoutBps, maxTokenDailyBps: dailyBps });
  const { params } = await chain.house();
  if (params.maxPayoutBps !== payoutBps || params.maxTokenDailyBps !== dailyBps) {
    const tokenOpenBps = Math.max(params.maxTokenOpenBps, payoutBps);
    await chain.send(await chain.ix.updateHouse(me, { ...params, maxPayoutBps: payoutBps, maxTokenOpenBps: tokenOpenBps, maxTokenDailyBps: dailyBps }));
    console.log(`Limits now: one call ${payoutBps / 100}% of the vault, one token ${dailyBps / 100}% a day${tokenOpenBps !== params.maxTokenOpenBps ? `, open calls on one token ${tokenOpenBps / 100}%` : ""}.`);
  }
}
// Tops the vault's capital up to VAULT_SOL from the admin wallet, keeping 0.5 SOL there for fees.
const wanted = BigInt(Math.round(Number(process.env.VAULT_SOL ?? 100) * 1e9));
const { capital } = await chain.vault();
if (capital < wanted) {
  const spare = BigInt(await connection.getBalance(me)) - 500_000_000n;
  const amount = wanted - capital < spare ? wanted - capital : spare;
  if (amount > 0n) {
    await chain.send(await chain.ix.deposit(me, amount));
    console.log(`Deposited ${Number(amount) / 1e9} SOL into the vault.`);
  }
  if (amount < wanted - capital) console.log(`The admin wallet is short: the vault has ${Number(capital + (amount > 0n ? amount : 0n)) / 1e9} of ${Number(wanted) / 1e9} SOL. Fund ${me} and run setup again.`);
}

// Accounts left from rounds: rounds and their vaults and markets, then positions once their round is gone.
const KINDS = {
  round: [87, 127, 165, 51, 73, 78, 116, 174], roundVault: [143, 169, 210, 32, 221, 123, 199, 119],
  market: [219, 190, 213, 55, 0, 227, 198, 154], position: [170, 188, 143, 228, 122, 64, 247, 208],
};
const legacy = async (kind: keyof typeof KINDS) =>
  connection.getProgramAccounts(PROGRAM_ID, { filters: [{ memcmp: { offset: 0, bytes: utils.bytes.bs58.encode(Buffer.from(KINDS[kind])) } }] });
let closed = 0, failed = 0;
const close = async (batch: { target: PublicKey; destination: PublicKey; round?: PublicKey }[]) => {
  try {
    await chain.send(...(await Promise.all(batch.map((b) => chain.ix.closeLegacy(me, b.target, b.destination, b.round ?? null)))));
    closed += batch.length;
  } catch (e) {
    if (batch.length > 1) for (const one of batch) await close([one]);
    else { failed++; console.log(`Couldn't close ${batch[0].target}: ${(e as Error).message.split("\n")[0]}`); }
  }
};
const inBatches = async (items: { target: PublicKey; destination: PublicKey; round?: PublicKey }[]) => {
  for (let i = 0; i < items.length; i += 6) await close(items.slice(i, i + 6));
};
const rounds = await legacy("round");
await inBatches(rounds.map((r) => ({ target: r.pubkey, destination: new PublicKey(r.account.data.subarray(57, 89)) })));
await inBatches([...await legacy("roundVault"), ...await legacy("market")].map((a) => ({ target: a.pubkey, destination: keeper })));
await inBatches((await legacy("position")).map((p) => ({
  target: p.pubkey, destination: new PublicKey(p.account.data.subarray(40, 72)), round: new PublicKey(p.account.data.subarray(8, 40)),
})));
if (closed || failed) console.log(`Closed ${closed} accounts left from rounds${failed ? `; ${failed} couldn't be closed` : ""}.`);

const c = await chain.config();
const v = await chain.vault();
const p = v.house.params;
console.log(`admin ${c.admin}\nkeeper ${c.keeper}\n$WIG mint ${c.wigMint}\nboost pot ${pda.boostWig()}
distribution wallet ${c.distributor.equals(PublicKey.default) ? "not set" : c.distributor}
vault ${pda.house()}: ${Number(v.balance) / 1e9} SOL, capital ${Number(v.capital) / 1e9} SOL
limits: payout ${p.maxPayoutBps / 100}% of capital per call, ${p.maxTokenOpenBps / 100}% open per token, ${p.maxTotalOpenBps / 100}% open in all, ${p.maxTokenDailyBps / 100}% paid per token per day, up to ${p.maxMultiplierBps / 10_000}x
reserve target ${p.reserveMultiplePct / 100}x the 30-day peak open liability, at least ${Number(p.minReserve) / 1e9} SOL; ${p.surplusShareBps / 100}% of the surplus to boost each week${p.paused ? "\nCALLS ARE PAUSED" : ""}`);
