// Runs the real keeper against a real local validator, using the short-rounds build and scripted prices.
// `pnpm e2e` checks payouts end to end; `pnpm e2e --keep` leaves the validator and keeper up for the frontend.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { createMint, getOrCreateAssociatedTokenAccount, mintTo } from "@solana/spl-token";
import { Connection, Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { pda, PROGRAM_ID, variant, type SideName } from "@wig/client";
import { Chain } from "../src/chain";
import { config } from "../src/config";
import { Keeper } from "../src/keeper";
import { SampleStore } from "../src/twap";

const keep = process.argv.includes("--keep");
const RPC = "http://127.0.0.1:8899";
const SOL = 1_000_000_000n;
const dir = mkdtempSync(join(tmpdir(), "wig-e2e-"));
const admin = Keypair.generate();
const so = new URL("../../program/target/short/wig.so", import.meta.url).pathname;

const validator = spawn("solana-test-validator", [
  "--ledger", join(dir, "ledger"), "--quiet", "--mint", admin.publicKey.toBase58(),
  "--upgradeable-program", PROGRAM_ID.toBase58(), so, admin.publicKey.toBase58(),
], { stdio: "inherit" });
const stop = () => validator.kill("SIGINT");
process.on("exit", stop);
process.on("SIGINT", () => process.exit(130));

const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
async function until<T>(what: string, seconds: number, check: () => Promise<T | null | undefined | false>): Promise<T> {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    const v = await check().catch(() => null);
    if (v) return v;
    await sleep(0.4);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const connection = new Connection(RPC, "confirmed");
await until("validator", 30, async () => (await connection.getSlot()) > 2 && (await connection.getAccountInfo(PROGRAM_ID)));

const keeperKey = Keypair.generate();
const as = (k: Keypair) => new Chain(connection, k);
const boss = as(admin);
const [up1, up2, down, solo] = Array.from({ length: 4 }, () => Keypair.generate());
await boss.send(...[keeperKey, up1, up2, down, solo].map((k) =>
  SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: k.publicKey, lamports: 100n * SOL })));

const wigMint = await createMint(connection, admin, admin.publicKey, null, 6);
const ata = (await getOrCreateAssociatedTokenAccount(connection, admin, wigMint, up1.publicKey)).address;
await mintTo(connection, admin, wigMint, ata, admin, 400_000n * 1_000_000n); // worth 0.4 SOL below
await boss.send(await boss.ix.initConfig(admin.publicKey, keeperKey.publicKey, wigMint));

// Real mainnet mints, so the frontend can show real token details in --keep mode.
const token = "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump";
const lonely = "2qEHjDLDLbuBgRYvsxhc5D6uDWAivNFZGan56P1tpump";
const durations = keep ? [15, 3600, 14400, 86400, 604800, 2592000] : [15];
const born = Date.now();
const keeperChain = as(keeperKey);
const keeper = new Keeper(
  keeperChain,
  new SampleStore(join(dir, "samples.db")),
  // Rises steadily, so Up always wins.
  async (mints) => ({
    solUsd: 100, rejected: [],
    agreed: new Map(mints.map((m) => [m, 0.001 * (1 + (Date.now() - born) / 1e6)])),
  }),
  { ...config, durations, twapWindow: 6, sampleSeconds: 1, wigPriceMint: null, wigPriceSol: 0.000001 },
  [token, lonely],
);
await keeper.postWigPrice();
await keeper.refreshListing();
await keeper.createRounds();
keeper.run().catch((e) => { console.error(e); process.exit(1); });

const round = pda.round(new PublicKey(token), 15, 0);
const oneSided = pda.round(new PublicKey(lonely), 15, 0);
const call = async (k: Keypair, r: PublicKey, side: SideName, stake: bigint, risk: number, wig: PublicKey | null = null) => {
  const c = as(k);
  await c.send(await c.ix.placeCall(k.publicKey, r, side, stake, risk, wig));
};
await Promise.all([
  call(up1, round, "up", 1n * SOL, 100, ata),
  call(up2, round, "up", 2n * SOL, 50),
  call(down, round, "down", 4n * SOL, 25),
  call(solo, oneSided, "up", 3n * SOL, 100),
  boss.send(SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: pda.boostVault(), lamports: 6n * SOL })),
]);
console.log("calls placed");
await assert.rejects(call(up2, round, "down", SOL, 5), /already in use/);

const program = keeperChain.program;
const final = (r: PublicKey) => async () => {
  const a = await program.account.round.fetch(r);
  return ["open", "locked"].includes(variant(a.status)) ? null : a;
};
const [settled, cancelled] = await Promise.all([until("settlement", 60, final(round)), until("cancel", 60, final(oneSided))]);
assert.equal(variant(settled.status), "upWon");
assert.equal(variant(cancelled.status), "cancelled");

const claim = async (k: Keypair, r: PublicKey) => {
  const c = as(k);
  await c.send(await c.ix.claim(k.publicKey, r));
  return BigInt((await program.account.position.fetch(pda.position(r, k.publicKey))).payout.toString());
};
assert.deepEqual(
  await Promise.all([claim(up1, round), claim(up2, round), claim(down, round), claim(solo, oneSided)]),
  [SOL + SOL / 2n, 2n * SOL + SOL / 2n, 3n * SOL, 3n * SOL],
);
await assert.rejects(claim(up1, round), /AlreadyClaimed|custom program error/);
console.log("payouts correct");

const epochId = settled.boostEpoch!.toNumber();
const epoch = await until("epoch funding", 75, async () => {
  const e = await program.account.boostEpoch.fetch(pda.epoch(epochId));
  return e.funded && e;
});
const c = as(up1);
await c.send(await c.ix.claimBoost(up1.publicKey, round, epochId, ata));
const position = await program.account.position.fetch(pda.position(round, up1.publicKey));
// $WIG worth 0.4 SOL caps the 1 SOL at risk.
const expected = (4n * SOL / 10n) * BigInt(epoch.pot.toString()) / BigInt(epoch.totalAtRisk.toString());
assert.equal(BigInt(position.boostPaid.toString()), expected);
console.log(`boost correct: ${Number(expected) / 1e9} SOL from a ${Number(epoch.pot) / 1e9} SOL pot`);
console.log("E2E PASSED");

if (keep) {
  mkdirSync(join(dir, "keys"));
  writeFileSync(join(dir, "keys", "user.json"), JSON.stringify([...up1.secretKey]));
  console.log(`Still running on ${RPC}. Funded test wallet: ${join(dir, "keys", "user.json")}`);
} else process.exit(0);
