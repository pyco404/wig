// The external wallet path on devnet: a throwaway Wallet Standard wallet, registered the way Phantom registers.
// Needs the app on :3000 and a keeper with open rounds. FUNDER lends it a little devnet SOL.
//   FUNDER=../keys/keeper-keypair.json tsx e2e/devnet-wallet.mts          place a call, writes the wallet to WALLET
//   WALLET=... tsx e2e/devnet-wallet.mts claim                             once that round is over
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { Connection, Keypair, sendAndConfirmTransaction, SystemProgram, Transaction, VersionedTransaction } from "@solana/web3.js";
import { getProgram, variant } from "@wig/client";
import { chromium } from "playwright-core";

const out = process.env.SHOTS ?? "./e2e/shots";
mkdirSync(out, { recursive: true });
const load = (path: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));
const file = process.env.WALLET ?? `${out}/devnet-wallet.json`;
const claiming = process.argv[2] === "claim";
const connection = new Connection(process.env.RPC_URL ?? "https://api.devnet.solana.com", { commitment: "confirmed", disableRetryOnRateLimit: true });
const wallet = existsSync(file) ? load(file) : Keypair.generate();
writeFileSync(file, JSON.stringify([...wallet.secretKey]), { mode: 0o600 });
if (!claiming && (await connection.getBalance(wallet.publicKey)) < 5e7) {
  const from = load(process.env.FUNDER!);
  await sendAndConfirmTransaction(connection, new Transaction().add(
    SystemProgram.transfer({ fromPubkey: from.publicKey, toPubkey: wallet.publicKey, lamports: 1e8 })), [from]);
}

const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const problems: string[] = [];
page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
await page.exposeFunction("testWalletSign", (bytes: number[]) => {
  const tx = VersionedTransaction.deserialize(Uint8Array.from(bytes));
  tx.sign([wallet]);
  return [...tx.serialize()];
});
// tsx wraps functions in a helper the browser doesn't have.
await page.addInitScript("window.__name = (f) => f");
await page.addInitScript(({ address, publicKey }) => {
  const account = { address, publicKey: Uint8Array.from(publicKey), chains: ["solana:devnet"], features: ["solana:signTransaction"] };
  let accounts: unknown[] = [];
  const listeners = new Set<(p: unknown) => void>();
  const change = (next: unknown[]) => { accounts = next; listeners.forEach((f) => f({ accounts })); };
  const w = {
    version: "1.0.0", name: "Test Wallet", chains: ["solana:devnet"],
    icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=",
    get accounts() { return accounts; },
    features: {
      "standard:connect": { version: "1.0.0", connect: async () => { change([account]); return { accounts }; } },
      "standard:disconnect": { version: "1.0.0", disconnect: async () => change([]) },
      "standard:events": { version: "1.0.0", on: (_: string, f: (p: unknown) => void) => { listeners.add(f); return () => listeners.delete(f); } },
      "solana:signTransaction": {
        version: "1.0.0", supportedTransactionVersions: ["legacy", 0],
        signTransaction: async (...inputs: { transaction: Uint8Array }[]) => Promise.all(inputs.map(async (i) => ({
          signedTransaction: Uint8Array.from(await (window as unknown as { testWalletSign(b: number[]): Promise<number[]> }).testWalletSign([...i.transaction])),
        }))),
      },
    },
  };
  const register = (api: { register(w: unknown): void }) => api.register(w);
  window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: register }));
  window.addEventListener("wallet-standard:app-ready", (e) => register((e as CustomEvent).detail));
}, { address: wallet.publicKey.toBase58(), publicKey: [...wallet.publicKey.toBytes()] });

/** The public RPC limits this query tightly, and the app is using it too. */
async function mine(tries = 5) {
  for (;;) {
    try {
      return await getProgram(connection).account.position.all([{ memcmp: { offset: 40, bytes: wallet.publicKey.toBase58() } }]);
    } catch (e) {
      if (--tries === 0) throw e;
      await new Promise((r) => setTimeout(r, 8000));
    }
  }
}
try {
  await page.goto("http://localhost:3000");
  const banner = page.getByRole("complementary", { name: "Sidebar" });
  await banner.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Test Wallet" }).click();
  await banner.getByRole("link", { name: /^Your wallet/ }).waitFor({ timeout: 15_000 });
  if (!claiming) {
    await page.getByRole("button", { name: "1h", exact: true }).click();
    await page.getByLabel("Stake", { exact: true }).fill("0.02");
    await page.getByText(/^0\.\d+ SOL available/).waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: /^Call Up on/ }).click({ timeout: 45_000 });
    await page.getByText("You called").waitFor({ timeout: 45_000 });
    await page.screenshot({ path: `${out}/devnet-call.png`, fullPage: true });
    const [p] = await mine();
    assert.equal(p.account.stake.toString(), "20000000");
    const round = await getProgram(connection).account.round.fetch(p.account.round);
    console.log(`DEVNET CALL PASSED: ${wallet.publicKey}, ${variant(round.status)}, locks ${new Date(round.lockTs.toNumber() * 1000).toISOString()}`);
  } else {
    await page.getByRole("navigation").getByRole("link", { name: "My calls" }).click();
    await page.getByRole("button", { name: /^Claim .* SOL$/ }).click({ timeout: 45_000 });
    await page.getByRole("listitem").getByText("Claimed", { exact: true }).waitFor({ timeout: 45_000 });
    await page.screenshot({ path: `${out}/devnet-claim.png`, fullPage: true });
    const [p] = await mine();
    assert.equal(p.account.payout.toString(), "20000000");
    console.log("DEVNET CLAIM PASSED: full refund of a one-sided round");
  }
} catch (e) {
  await page.screenshot({ path: `${out}/devnet-failure.png`, fullPage: true });
  throw e;
} finally {
  console.log(problems.length ? [...new Set(problems)].join("\n") : "no page errors");
  await browser.close();
}
