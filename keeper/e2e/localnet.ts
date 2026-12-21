// Runs the real keeper against a real local validator, using the short-rounds build and scripted prices.
// `pnpm e2e` checks payouts end to end; `pnpm e2e --keep` leaves the validator and keeper up for the frontend.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { createMint, createTransferInstruction, getAccount, getOrCreateAssociatedTokenAccount, mintTo, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { confirm, pda, PROGRAM_ID, variant, type SideName } from "@wig/client";
import { Chain } from "../src/chain";
import { config } from "../src/config";
import { HoldingStore } from "../src/holdings";
import { Keeper } from "../src/keeper";
import { Distributor } from "../src/distributor";
import { TestSwapper } from "../src/swap";
import { serveApi } from "../src/api";
import { TokenStore } from "../src/tokens";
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
await boss.send(await boss.ix.initBoost(admin.publicKey, wigMint, TOKEN_PROGRAM_ID));

// Real mainnet mints, so the frontend can show real token details in --keep mode.
const token = "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump";
const lonely = "2qEHjDLDLbuBgRYvsxhc5D6uDWAivNFZGan56P1tpump";
// Creator fees: 6 SOL, swapped in 3 chunks for $WIG the admin holds.
const fees = Keypair.generate();
await boss.send(SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: fees.publicKey, lamports: 6n * SOL + SOL / 20n }));
const dealerAta = (await getOrCreateAssociatedTokenAccount(connection, admin, wigMint, admin.publicKey)).address;
await mintTo(connection, admin, wigMint, dealerAta, admin, 100_000_000n * 1_000_000n);
const wigToken = { mint: wigMint, tokenProgram: TOKEN_PROGRAM_ID, decimals: 6 };
await boss.send(await boss.ix.updateConfig(admin.publicKey, { distributor: fees.publicKey }));
const distributor = new Distributor(
  as(fees),
  new TestSwapper(connection, fees, admin, wigToken, async () => BigInt((await boss.config()).wigPrice.toString())),
  wigToken, { chunks: 3, keep: SOL / 20n, minimum: SOL / 100n, leadSeconds: 0 },
);

// Made up, to show both launchpads and a quote asset that isn't SOL.
const tokens = new TokenStore(join(dir, "samples.db"));
tokens.put({ mint: token, category: "new", launchpad: "pumpfun", via: "program", quoteMint: "So11111111111111111111111111111111111111112", quoteSymbol: "SOL", curve: null, liquidityUsd: 2_000_000, listed: true });
tokens.put({ mint: lonely, category: "established", launchpad: "stonkfun", via: "program", quoteMint: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh", quoteSymbol: "NVDAx", curve: null, liquidityUsd: 60_000, listed: true });
if (keep) tokens.put({ mint: "So11111111111111111111111111111111111111112", category: "majors", launchpad: null, via: "none", quoteMint: null, quoteSymbol: null, curve: null, liquidityUsd: null, listed: true });

const durations = keep ? [15, 3600, 14400, 86400, 604800, 2592000] : [15];
const born = Date.now();
const keeperChain = as(keeperKey);
const program = keeperChain.program;
const keeper = new Keeper(
  keeperChain,
  new SampleStore(join(dir, "samples.db")),
  new HoldingStore(join(dir, "samples.db")),
  {
    // Rises steadily, so Up always wins.
    prices: async (mints) => ({
      solUsd: 100, rejected: [],
      agreed: new Map(mints.map((m) => [m, 0.001 * (1 + (Date.now() - born) / 1e6)])),
    }),
    majors: keep ? ["So11111111111111111111111111111111111111112"] : [],
    candidates: async () => ({ new: [token], established: [lonely] }),
    learn: async () => {},
    measure: async () => {},
    check: async (mint) => {
      const row = tokens.all().get(mint);
      return row ? { ok: true, token: row } : { ok: false, reason: "It has $412 of liquidity. Rounds need at least $8,000." };
    },
  },
  tokens,
  { ...config, durations, listingSeconds: 60, twapWindow: 6, sampleSeconds: 1, holdWindow: 12, snapshotSeconds: 2, wigPriceMint: null, wigPriceSol: 0.000001 },
);
await keeper.postWigPrice();
serveApi(tokens, keeper, 8788, "127.0.0.1");
const holdingOf = () => program.account.holding.fetch(pda.holding(up1.publicKey));
// "24h" is 12 seconds here. up1's $WIG must count only after it has been held that long.
const heldFrom = Date.now();
while (!(await program.account.holding.fetchNullable(pda.holding(up1.publicKey)))) {
  assert(Date.now() - heldFrom < 40_000, "holding was never posted");
  await keeper.trackHoldings();
  await sleep(0.5);
}
assert(Date.now() - heldFrom >= 11_000, "holding posted before the window passed");
assert.equal((await holdingOf()).amount.toString(), (400_000n * 1_000_000n).toString());
console.log("24h minimum posted by the keeper");
await keeper.refreshListing();
await keeper.advanceRounds();
await keeper.createRounds();
keeper.run().catch((e) => { console.error(e); process.exit(1); });

const round = pda.round(new PublicKey(token), 15, 0);
const oneSided = pda.round(new PublicKey(lonely), 15, 0);
const call = async (k: Keypair, r: PublicKey, side: SideName, stake: bigint, risk: number, holds = false) => {
  const c = as(k);
  await c.send(await c.ix.placeCall(k.publicKey, r, side, stake, risk, holds));
};
await Promise.all([
  call(up1, round, "up", 1n * SOL, 100, true),
  call(up2, round, "up", 2n * SOL, 50),
  call(down, round, "down", 4n * SOL, 25),
  call(solo, oneSided, "up", 3n * SOL, 100),
  // 6 SOL at 0.000001 SOL each
  distributor.runOnce().then((raw) => assert.equal(raw, 6_000_000n * 1_000_000n)),
]);
console.log("calls placed");
await assert.rejects(call(up2, round, "down", SOL, 5), /already in use/);

const final = (r: PublicKey) => async () => {
  const a = await program.account.round.fetch(r);
  return ["open", "locked"].includes(variant(a.status)) ? null : a;
};
const [settled, cancelled] = await Promise.all([until("settlement", 60, final(round)), until("cancel", 60, final(oneSided))]);
assert.equal(variant(settled.status), "upWon");
// Rolling: the next round opened in the same transaction, so at the very moment this one locked.
const next = await program.account.round.fetchNullable(pda.round(new PublicKey(token), 15, 1));
if (next) assert(next.openTs.toNumber() - settled.lockTs.toNumber() <= 4, "next round opened late");
assert.equal(variant(cancelled.status), "cancelled");

// The keeper frees boost capacity on its own, before anyone claims.
await until("capacity release", 20, async () => (await holdingOf()).capacityUsed.isZero());
console.log("capacity released by the keeper");

const claim = async (k: Keypair, r: PublicKey, holds = false) => {
  const c = as(k);
  await c.send(await c.ix.claim(k.publicKey, r, holds));
  return BigInt((await program.account.position.fetch(pda.position(r, k.publicKey))).payout.toString());
};
assert.deepEqual(
  await Promise.all([claim(up1, round, true), claim(up2, round), claim(down, round), claim(solo, oneSided)]),
  // Each winner won 0.5 SOL, less 1%.
  [SOL + 495n * SOL / 1000n, 2n * SOL + 495n * SOL / 1000n, 3n * SOL, 3n * SOL],
);
await assert.rejects(claim(up1, round, true), /AlreadyClaimed|custom program error/);
console.log("payouts correct");
assert.equal(await distributor.collect(), SOL / 100n);
console.log("win fee collected from the boost vault");

const epochId = settled.boostEpoch!.toNumber();
const epoch = await until("epoch funding", 75, async () => {
  const e = await program.account.boostEpoch.fetch(pda.epoch(epochId));
  return e.funded && e;
});
const c = as(up1);
await c.send(await c.ix.claimBoost(up1.publicKey, round, epochId, wigMint, TOKEN_PROGRAM_ID));
const position = await program.account.position.fetch(pda.position(round, up1.publicKey));
// $WIG worth 0.4 SOL caps the 1 SOL at risk.
const expected = (4n * SOL / 10n) * BigInt(epoch.pot.toString()) / BigInt(epoch.totalAtRisk.toString());
assert.equal(BigInt(position.boostPaid.toString()), expected);
assert.equal((await getAccount(connection, ata)).amount, 400_000n * 1_000_000n + expected);
console.log(`boost correct: ${Number(expected) / 1e6} $WIG from a ${Number(epoch.pot) / 1e6} $WIG pot, paid to the wallet`);

// A caller opens a round themselves and pays its rent.
const opened = await keeper.openRound({ mint: new PublicKey(token), duration: 3600, user: solo.publicKey, side: "up", stake: SOL, risk: 25, holds: false });
if (keep) assert("error" in opened);
else {
  assert("transaction" in opened);
  const tx = Transaction.from(Buffer.from(opened.transaction, "base64"));
  tx.partialSign(solo);
  await confirm(connection, await connection.sendRawTransaction(tx.serialize()), opened.lastValidBlockHeight);
  assert((await program.account.round.fetch(pda.round(new PublicKey(token), 3600, 0))).rentPayer.equals(solo.publicKey));
  assert.deepEqual(await keeper.openRound({ mint: Keypair.generate().publicKey, duration: 3600, user: solo.publicKey, side: "up", stake: SOL, risk: 25, holds: false }),
    { error: "It has $412 of liquidity. Rounds need at least $8,000." });
  console.log("caller-opened round correct");
}

// Selling shows up in the next snapshot, and the empty holding is closed.
await c.send(createTransferInstruction(ata, dealerAta, up1.publicKey, 400_000n * 1_000_000n + expected));
await until("holding to close after selling", 20, async () => !(await connection.getAccountInfo(pda.holding(up1.publicKey))));
console.log("holding removed after selling");
console.log("E2E PASSED");

if (keep) {
  mkdirSync(join(dir, "keys"));
  writeFileSync(join(dir, "keys", "admin.json"), JSON.stringify([...admin.secretKey]));
  console.log(`Still running on ${RPC}. For the browser test: ADMIN_KEY=${join(dir, "keys", "admin.json")}`);
} else process.exit(0);
