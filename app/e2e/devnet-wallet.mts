// The external wallet path on devnet: a throwaway Wallet Standard wallet, registered the way Phantom registers.
// Needs the app (APP_URL, default :3000) and the devnet keeper. FUNDER lends it a little devnet SOL.
//   FUNDER=../keys/keeper-keypair.json tsx e2e/devnet-wallet.mts          place a 1h call, writes the wallet to WALLET
//   WALLET=... tsx e2e/devnet-wallet.mts settled                           once the keeper has settled it
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { Connection, Keypair, sendAndConfirmTransaction, SystemProgram, Transaction, VersionedTransaction } from "@solana/web3.js";
import { callFilters, getProgram, variant } from "@wig/client";
import { chromium } from "playwright-core";

const out = process.env.SHOTS ?? "./e2e/shots";
mkdirSync(out, { recursive: true });
const load = (path: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));
const file = process.env.WALLET ?? `${out}/devnet-wallet.json`;
const claiming = process.argv[2] === "settled";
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
      return await getProgram(connection).account.call.all([callFilters.user(wallet.publicKey)]);
    } catch (e) {
      if (--tries === 0) throw e;
      await new Promise((r) => setTimeout(r, 8000));
    }
  }
}
try {
  await page.goto(process.env.APP_URL ?? "http://localhost:3000");
  const banner = page.getByRole("complementary", { name: "Sidebar" });
  await banner.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Test Wallet" }).click();
  await banner.getByRole("link", { name: /^Your wallet/ }).waitFor({ timeout: 15_000 });
  if (!claiming) {
    // SOL: a new token may be too young to call.
    await page.getByRole("group", { name: "Token type" }).getByRole("button", { name: "More" }).click();
    await page.locator("li:visible").getByText("$SOL", { exact: true }).click();
    await page.getByRole("heading", { level: 1, name: /\$SOL where/ }).waitFor();
    await page.getByRole("button", { name: "1h", exact: true }).click();
    await page.getByLabel("Target").waitFor({ timeout: 30_000 });
    await page.getByLabel("Stake", { exact: true }).fill("0.02");
    await page.getByText(/^0\.\d+ SOL available/).waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: /^Call Up on/ }).click({ timeout: 45_000 });
    await page.getByText(/^Call placed at/).waitFor({ timeout: 45_000 });
    await page.screenshot({ path: `${out}/devnet-call.png`, fullPage: true });
    const [c] = await mine();
    assert.equal(c.account.stake.toString(), "20000000");
    console.log(`DEVNET CALL PASSED: ${wallet.publicKey}, ends ${new Date(c.account.deadlineTs.toNumber() * 1000).toISOString()}`);
  } else {
    // The keeper pays out when it settles: the call shows as finished.
    await page.getByRole("navigation").getByRole("link", { name: "My calls" }).click();
    await page.getByRole("button", { name: "Finished" }).click();
    await page.getByText(/^(Hit|Missed|Refunded|Voided)/).first().waitFor({ timeout: 45_000 });
    await page.screenshot({ path: `${out}/devnet-settled.png`, fullPage: true });
    const [c] = await mine();
    console.log(`DEVNET SETTLED PASSED: ${variant(c.account.status)}, paid ${c.account.payout.toString()} lamports`);
  }
} catch (e) {
  await page.screenshot({ path: `${out}/devnet-failure.png`, fullPage: true });
  throw e;
} finally {
  console.log(problems.length ? [...new Set(problems)].join("\n") : "no page errors");
  await browser.close();
}
