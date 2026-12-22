// Runs the real keeper against a real local validator, using the short build (an extra 20-second deadline and
// 45-second boost epochs) and scripted prices. `pnpm e2e` checks calls end to end; `pnpm e2e --keep` leaves the
// validator and keeper up for the frontend.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { BN } from "@coral-xyz/anchor";
import { createMint, createTransferInstruction, getAccount, getOrCreateAssociatedTokenAccount, mintTo, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { type CallStatusName, confirm, pda, PRICE_SCALE, PROGRAM_ID, quoteInstruction, type Quote, variant, type SideName } from "@wig/client";
import { serveApi } from "../src/api";
import { Chain } from "../src/chain";
import { config } from "../src/config";
import { Distributor } from "../src/distributor";
import { PriceHistory } from "../src/history";
import { HoldingStore } from "../src/holdings";
import { Keeper } from "../src/keeper";
import { buildTable, DEADLINES, type Outcome } from "../src/odds";
import { OddsStore } from "../src/odds-store";
import { signQuote } from "../src/quotes";
import { FundingFlags } from "../src/screen";
import { TestSwapper } from "../src/swap";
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
/** hitter: Up, hits, holds $WIG. misser: Down, misses, holds $WIG. rugDown/rugUp: either side of a rug. trader: voided. api: places through /quote. */
const [hitter, misser, rugDown, rugUp, trader, api] = Array.from({ length: 6 }, () => Keypair.generate());
await boss.send(...[keeperKey, hitter, misser, rugDown, rugUp, trader, api].map((k) =>
  SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: k.publicKey, lamports: 20n * SOL })));

const wigMint = await createMint(connection, admin, admin.publicKey, null, 6);
const ata = (await getOrCreateAssociatedTokenAccount(connection, admin, wigMint, hitter.publicKey)).address;
await mintTo(connection, admin, wigMint, ata, admin, 400_000n * 1_000_000n); // worth 0.4 SOL below
// The misser holds some too, so its call has $WIG to release.
const missAta = (await getOrCreateAssociatedTokenAccount(connection, admin, wigMint, misser.publicKey)).address;
await mintTo(connection, admin, wigMint, missAta, admin, 100_000n * 1_000_000n);
await boss.send(await boss.ix.initConfig(admin.publicKey, keeperKey.publicKey, wigMint));
await boss.send(await boss.ix.initBoost(admin.publicKey, wigMint, TOKEN_PROGRAM_ID));
await boss.send(await boss.ix.initHouse(admin.publicKey));
// 300 SOL, so one call can pay 3 SOL.
await boss.send(await boss.ix.deposit(admin.publicKey, 300n * SOL));
// Hits count from 2 seconds after a call.
const { params } = await boss.house();
await boss.send(await boss.ix.updateHouse(admin.publicKey, { ...params, minHitDelay: new BN(2) }));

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

const db = join(dir, "keeper.db");
const tokens = new TokenStore(db);
tokens.put({ mint: token, category: "new", launchpad: "pumpfun", via: "program", quoteMint: "So11111111111111111111111111111111111111112", quoteSymbol: "SOL", curve: null, liquidityUsd: 2_000_000, listed: true });
tokens.put({ mint: lonely, category: "established", launchpad: "stonkfun", via: "program", quoteMint: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh", quoteSymbol: "NVDAx", curve: null, liquidityUsd: 60_000, listed: true });

// Odds from made-up outcomes, so /odds and /quote have a table.
const odds = new OddsStore(db);
const fake: (Outcome & { open: number })[] = [];
for (const hours of DEADLINES) for (const dir of ["up", "down"] as const) for (let i = 0; i < 2000; i++)
  fake.push({ tier: "1M-10M", dir, hours, token: `t${i % 10}`, reach: (i % 100) / 25, open: i * 3600 });
odds.addOutcomes(fake, "backfill");
odds.rebuild(0, Math.floor(Date.now() / 1000));

const born = Date.now();
/** What happens to the second token: it falls 99%, and then nobody has a price for it. */
let rug: "no" | "low" | "gone" = "no";
/** Rises about 1.5% every 15 seconds. */
const priceOf = (m: string) => 0.001 * (1 + (Date.now() - born) / 1e6) * (m === lonely && rug === "low" ? 0.01 : 1);
const samples = new SampleStore(db);
// Two days of history, so the token can be quoted: a steady wobble of about 2% an hour.
const now0 = Math.floor(Date.now() / 1000);
for (let ts = now0 - 2 * 86400; ts < now0; ts += 300) samples.add(token, ts, 0.001 * Math.exp(0.02 * Math.sin(ts / 1800)));
const traders = new Set([trader.publicKey.toBase58()]);
const keeperChain = as(keeperKey);
const program = keeperChain.program;
const keeper = new Keeper({
  chain: keeperChain, samples, tokens, odds, supply: async () => 1e9,
  holdings: new HoldingStore(db),
  history: new PriceHistory(db, samples, null),
  holders: { creator: async () => null, top: async () => [], share: async () => 0 },
  // The trader trades the token as soon as their call is open.
  trades: { traded: async (user) => traders.has(user) },
  funding: new FundingFlags(db, (user) => keeperChain.firstFunder(user)),
  market: {
    prices: async (mints) => {
      const gone = (m: string) => m === lonely && rug === "gone";
      return { solUsd: 100, rejected: mints.filter(gone).map((mint) => ({ mint })), agreed: new Map(mints.filter((m) => !gone(m)).map((m) => [m, priceOf(m)])) };
    },
    majors: [],
    candidates: async () => ({ new: [token], established: [lonely] }),
    learn: async () => {},
    measure: async () => {},
    check: async (mint) => {
      const row = tokens.all().get(mint);
      return row ? { ok: true, token: row } : { ok: false, reason: "It has $412 of liquidity. Calls need at least $20,000." };
    },
  },
}, {
  ...config, listingSeconds: 60, twapWindow: 6, sampleSeconds: 1, fallingSeconds: 0.5, maxGapSeconds: 8, deadAfterSeconds: 3, voidCheckSeconds: 2,
  historySeconds: 60, holdWindow: 12, snapshotSeconds: 2, wigPriceMint: null, wigPriceSol: 0.000001, closeAfterSeconds: 0, minMarketCapUsd: 0,
});
await keeper.postWigPrice();
serveApi({ tokens, odds, funding: new FundingFlags(db, async () => null), chain: keeperChain, keeper }, 8788, "127.0.0.1");
const holdingOf = () => program.account.holding.fetch(pda.holding(hitter.publicKey));
// "24h" is 12 seconds here. The hitter's $WIG must count only after it has been held that long.
const heldFrom = Date.now();
while (!(await program.account.holding.fetchNullable(pda.holding(hitter.publicKey))) || !(await program.account.holding.fetchNullable(pda.holding(misser.publicKey)))) {
  assert(Date.now() - heldFrom < 40_000, "holding was never posted");
  await keeper.trackHoldings();
  await sleep(0.5);
}
assert(Date.now() - heldFrom >= 11_000, "holding posted before the window passed");
assert.equal((await holdingOf()).amount.toString(), (400_000n * 1_000_000n).toString());
console.log("24h minimum posted by the keeper");
await keeper.refreshListing();
keeper.run().catch((e) => { console.error(e); process.exit(1); });

/** A 20-second call signed by the keeper, as /quote would, but for the short build's extra deadline. */
let nonce = 1n;
const call = async (k: Keypair, mint: string, side: SideName, move: number, o: { stake?: bigint; risk?: number; multiplierBps?: number; holds?: boolean } = {}) => {
  const entry = priceOf(mint);
  const q: Quote = {
    user: k.publicKey, mint: new PublicKey(mint), side, entryPrice: BigInt(Math.round(entry * PRICE_SCALE)), targetPrice: BigInt(Math.round(entry * (1 + move) * PRICE_SCALE)),
    duration: 20, stake: o.stake ?? SOL, risk: o.risk ?? 100, multiplierBps: o.multiplierBps ?? 20_000, chanceBps: 4_500, maxPayout: 10n * SOL,
    expiresTs: Math.floor(Date.now() / 1000) + 30, nonce: nonce++,
  };
  const { message, signature } = signQuote(keeperKey, q);
  const c = as(k);
  await c.send(quoteInstruction(keeperKey.publicKey, message, signature), await c.ix.placeCall(q, o.holds ? wigMint : null));
  return pda.call(k.publicKey, q.nonce);
};
const status = (key: PublicKey) => async () => {
  const c = await program.account.call.fetch(key);
  return variant<CallStatusName>(c.status) !== "open" && c;
};

const [hitCall, missCall, voided] = await Promise.all([
  call(hitter, token, "up", 0.005, { holds: true }),
  call(misser, token, "down", -0.005, { stake: 2n * SOL, risk: 50, holds: true }),
  call(trader, token, "up", 0.5),
]);
console.log("calls placed");

const hit = await until("the hit", 40, status(hitCall));
// Creator fees bought back into the pot of the epoch the hit counts in: 6 SOL at 0.000001 SOL each.
assert.equal(await distributor.runOnce(), 6_000_000n * 1_000_000n);
assert.equal(variant(hit.status), "hit");
assert(hit.hitTs.toNumber() >= hit.placedTs.toNumber() + 2, "hit counted before the minimum delay");
// 1 SOL at 100% risk, 2x: pays the 2 SOL won.
assert.equal(hit.paid.toString(), String(2n * SOL));
console.log("hit paid");
const v = await until("the void", 40, status(voided));
assert.equal(variant(v.status), "void");
assert.equal(v.paid.toString(), String(SOL));
console.log("trading the token voided the call, stake refunded");
const miss = await until("the miss", 40, status(missCall));
assert.equal(variant(miss.status), "miss");
// 2 SOL at 50%: 1 SOL kept by the vault, 1 SOL back.
assert.equal(miss.paid.toString(), String(SOL));
// Its 0.1 SOL of $WIG is free again.
assert.equal((await program.account.holding.fetch(pda.holding(misser.publicKey))).capacityUsed.toString(), "0");
console.log("miss paid what wasn't at risk, $WIG released");

// A token rugs during two calls: Down hits even though its target was far below the last price, Up misses.
const [down, up] = await Promise.all([call(rugDown, lonely, "down", -0.8), call(rugUp, lonely, "up", 0.5)]);
await sleep(4);
rug = "low";
await sleep(2);
rug = "gone";
const rugged = await until("the rug", 40, status(down));
assert.equal(variant(rugged.status), "hit");
assert.equal(rugged.paid.toString(), String(2n * SOL));
assert.equal(variant((await until("the Up call on the rug", 40, status(up))).status), "miss");
rug = "no";
console.log("rug paid Down, and Up missed at the deadline");

// The same call through the API, as the app places it: odds, then a quote to sign.
const slider = await (await fetch(`http://127.0.0.1:8788/odds?mint=${token}`)).json() as { curves: Record<SideName, Record<number, { target: number; chance: number; multiplier: number; maxPayout: string }[]>> };
const point = slider.curves.up[1][3];
assert(point && point.chance > 0.05 && point.multiplier > 1, JSON.stringify(slider).slice(0, 300));
const ask = (body: object) => fetch("http://127.0.0.1:8788/quote", { method: "POST", body: JSON.stringify({ user: api.publicKey.toBase58(), mint: token, side: "up", hours: 1, target: point.target, stake: String(SOL / 10n), risk: 50, ...body }) });
const quoted = await (await ask({})).json() as { transaction: string; lastValidBlockHeight: number; quote: { call: string; multiplier: number } };
const tx = Transaction.from(Buffer.from(quoted.transaction, "base64"));
tx.partialSign(api);
await confirm(connection, await connection.sendRawTransaction(tx.serialize()), quoted.lastValidBlockHeight);
const placed = await program.account.call.fetch(new PublicKey(quoted.quote.call));
assert.equal(placed.deadlineTs.toNumber() - placed.placedTs.toNumber(), 3600);
assert.equal(placed.multiplierBps / 10_000, quoted.quote.multiplier);
const refused = await ask({ stake: String(100n * SOL) });
assert.equal(refused.status, 409);
assert.match((await refused.json() as { error: string }).error, /vault can pay at most/);
console.log("odds and a signed quote through the API, placed by the caller");

// The vault: 1 SOL kept from the miss, 1 + 1 SOL won by the two hits over their stakes, Up on the rug kept 1 SOL.
const vault = await (await fetch("http://127.0.0.1:8788/vault")).json() as Record<string, number>;
assert.deepEqual([vault.calls, vault.hits, vault.kept, vault.paid], [4, 2, 2, 4]);
assert.equal(vault.profit, 0);
assert(Math.abs(vault.openLiability - Number(placed.payout) / 1e9) < 1e-9);
console.log("vault stats correct");
const board = await (await fetch("http://127.0.0.1:8788/leaderboard")).json() as { user: string; profit: number }[];
assert.deepEqual(new Set(board.slice(0, 2).map((b) => `${b.user} ${b.profit}`)), new Set([hitter, rugDown].map((k) => `${k.publicKey.toBase58()} 1`)));
assert.deepEqual(board.slice(2).map((b) => b.profit), [-1, -1]);
console.log("leaderboard correct");

// Boost: the hit counted 0.4 SOL of $WIG, at 1.5x for holding 0.4% of all of it, and is paid at most half its payout.
const epochId = hit.boostEpoch!.toNumber();
const epoch = await until("epoch funding", 75, async () => {
  const e = await program.account.boostEpoch.fetch(pda.epoch(epochId));
  return e.funded && e;
});
const c = as(hitter);
await c.send(await c.ix.claimBoost(hitter.publicKey, hitCall, epochId, wigMint, TOKEN_PROGRAM_ID));
const claimed = await program.account.call.fetch(hitCall);
assert.equal(epoch.totalWeight.toString(), String((4n * SOL / 10n) * 150n / 100n));
const portion = BigInt(epoch.pot.toString());
// Half of the 2 SOL payout is 1 SOL, which is 1M $WIG at 0.000001 SOL each.
const expected = portion < 1_000_000n * 1_000_000n ? portion : 1_000_000n * 1_000_000n;
assert.equal(BigInt(claimed.boostPaid.toString()), expected);
assert.equal((await getAccount(connection, ata)).amount, 400_000n * 1_000_000n + expected);
console.log(`boost correct: ${Number(expected) / 1e6} $WIG from a ${Number(epoch.pot) / 1e6} $WIG pot, paid to the wallet`);

// Finished calls are closed and their rent returned; results stay in the keeper's log.
await keeper.closeCalls();
for (const key of [hitCall, missCall, voided, down, up]) assert.equal(await connection.getAccountInfo(key), null, `${key} not closed`);
const history = await (await fetch(`http://127.0.0.1:8788/calls?user=${hitter.publicKey.toBase58()}`)).json() as { status: string }[];
assert.deepEqual(history.map((h) => h.status), ["hit"]);
console.log("finished calls closed, results kept");

// Selling shows up in the next snapshot, and the empty holding is closed.
await c.send(createTransferInstruction(ata, dealerAta, hitter.publicKey, 400_000n * 1_000_000n + expected));
await until("holding to close after selling", 20, async () => !(await connection.getAccountInfo(pda.holding(hitter.publicKey))));
console.log("holding removed after selling");
console.log("E2E PASSED");

if (keep) {
  mkdirSync(join(dir, "keys"));
  writeFileSync(join(dir, "keys", "admin.json"), JSON.stringify([...admin.secretKey]));
  console.log(`Still running on ${RPC}. For the browser test: ADMIN_KEY=${join(dir, "keys", "admin.json")}`);
} else process.exit(0);
