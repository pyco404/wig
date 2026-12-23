// Moves the treasury by hand, signed by the admin key (ADMIN_KEYPAIR):
//
//   pnpm treasury status
//   pnpm treasury fund-vault <SOL>
//   pnpm treasury withdraw-vault <SOL> <address>
//   pnpm treasury fund-boost <$WIG>
//   pnpm treasury withdraw-boost <$WIG> <address>
//
// Withdrawals take at most the free balance: the vault's capital less its open liability, and the pot's $WIG less what
// funded epochs have promised to winners. Asks before sending, unless --yes. Every move is logged on-chain.
import { createInterface } from "node:readline/promises";
import { Connection, PublicKey } from "@solana/web3.js";
import { wigAccountFor } from "@wig/client";
import { Chain } from "./chain";
import { assertNotMainnet, config, loadKeypair } from "./config";
import { shown, treasuryStatus, units } from "./treasury";

const [command, amountText, to] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const yes = process.argv.includes("--yes");
const USAGE = "Usage: pnpm treasury status | fund-vault <SOL> | withdraw-vault <SOL> <address> | fund-boost <$WIG> | withdraw-boost <$WIG> <address> [--yes]";

if (!process.env.ADMIN_KEYPAIR) throw new Error("Set ADMIN_KEYPAIR to the admin's key file. The keeper's own key can't move the treasury.");
const connection = new Connection(config.rpcUrl, "confirmed");
await assertNotMainnet(connection);
const admin = loadKeypair(process.env.ADMIN_KEYPAIR);
const chain = new Chain(connection, admin);
const s = await treasuryStatus(chain);
if (s.admin !== admin.publicKey.toBase58()) throw new Error(`ADMIN_KEYPAIR is ${admin.publicKey}, but the admin is ${s.admin}.`);
const SOL = 9, WIG = s.boost.wigDecimals;
const status = async () => console.log(`Vault: ${shown(s.vault.capital, SOL)} SOL capital, ${shown(s.vault.openLiability, SOL)} SOL open liability, ${shown(s.vault.free, SOL)} SOL free to withdraw
Boost pot: ${shown(s.boost.wig, WIG)} $WIG, ${shown(s.boost.promised, WIG)} promised to winners, ${shown(s.boost.free, WIG)} free to withdraw
Admin wallet: ${shown(BigInt(await connection.getBalance(admin.publicKey)), SOL)} SOL`);

const confirmSend = async (what: string) => {
  if (yes) return;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`${what}. Send? [y/N] `);
  rl.close();
  if (!/^y(es)?$/i.test(answer.trim())) { console.log("Nothing sent."); process.exit(0); }
};
const address = () => {
  if (!to) throw new Error(USAGE);
  return new PublicKey(to);
};
const wigMint = new PublicKey(s.boost.wigMint), tokenProgram = new PublicKey(s.boost.tokenProgram);

if (command === "status") await status();
else if (command === "fund-vault") {
  const amount = units(amountText ?? "", SOL);
  await confirmSend(`Fund vault with ${shown(amount, SOL)} SOL from ${admin.publicKey}`);
  console.log(`Funded: ${await chain.send(await chain.ix.deposit(admin.publicKey, amount))}`);
} else if (command === "withdraw-vault") {
  const amount = units(amountText ?? "", SOL), dest = address();
  if (amount > s.vault.free) throw new Error(`Only ${shown(s.vault.free, SOL)} SOL is free: the rest covers open calls.`);
  await confirmSend(`Withdraw ${shown(amount, SOL)} SOL from the vault to ${dest}`);
  console.log(`Withdrawn: ${await chain.send(await chain.ix.withdraw(admin.publicKey, amount, dest))}`);
} else if (command === "fund-boost") {
  const amount = units(amountText ?? "", WIG);
  await confirmSend(`Fund boost with ${shown(amount, WIG)} $WIG from ${admin.publicKey}`);
  console.log(`Funded: ${await chain.send(await chain.ix.fundBoost(admin.publicKey, amount, wigMint, tokenProgram))}`);
} else if (command === "withdraw-boost") {
  const amount = units(amountText ?? "", WIG), dest = address();
  if (amount > s.boost.free) throw new Error(`Only ${shown(s.boost.free, WIG)} $WIG is free: the rest is promised to winners.`);
  await confirmSend(`Withdraw ${shown(amount, WIG)} $WIG from the boost pot to ${dest}`);
  console.log(`Withdrawn: ${await chain.send(wigAccountFor(admin.publicKey, dest, wigMint, tokenProgram), await chain.ix.withdrawBoost(admin.publicKey, amount, dest, wigMint, tokenProgram))}`);
} else throw new Error(USAGE);
if (command !== "status") { Object.assign(s, await treasuryStatus(chain)); await status(); }
