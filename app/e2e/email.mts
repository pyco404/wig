// The email login path: app-created wallet, deposit, a call, and withdrawals. Same setup as browser.mts.
import { mkdirSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { getProgram, pda } from "@wig/client";
import { getOrCreateAssociatedTokenAccount, mintTo } from "@solana/spl-token";
import { chromium } from "playwright-core";

const out = process.env.SHOTS ?? "./e2e/shots";
mkdirSync(out, { recursive: true });
const connection = new Connection("http://127.0.0.1:8899", "confirmed");
const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(process.env.ADMIN_KEY!, "utf8"))));
const { wigMint } = await getProgram(connection).account.config.fetch(pda.config());
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const problems: string[] = [];
page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));

try {
  await page.goto("http://localhost:3000");
  // The other path: an email login with an app-created wallet. Localnet uses a stand-in for Privy.
  await page.getByRole("complementary").getByRole("button", { name: "Sign in" }).click();
  await page.screenshot({ path: `${out}/sign-in.png` });
  await page.getByRole("button", { name: "Continue with Google" }).waitFor();
  await page.getByLabel("Email", { exact: true }).fill("test@example.com");
  await page.getByRole("button", { name: "Email me a code" }).click();
  await page.getByLabel(/Enter the code/).fill("123456");
  await page.getByRole("dialog").getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("complementary").getByRole("link", { name: /^Your wallet/ }).click();
  const deposit = new PublicKey(await page.getByTestId("address").innerText());
  await page.screenshot({ path: `${out}/deposit.png`, fullPage: true });
  await connection.confirmTransaction(await connection.requestAirdrop(deposit, 3e9), "confirmed");
  const its = await getOrCreateAssociatedTokenAccount(connection, admin, wigMint, deposit);
  await mintTo(connection, admin, wigMint, its.address, admin, 500n * 1_000_000n);
  await page.getByText("3 SOL", { exact: true }).waitFor({ timeout: 30_000 });
  // Calls sign with the embedded wallet too.
  await page.getByRole("navigation").getByRole("link", { name: "Call", exact: true }).click();
  await page.getByRole("button", { name: /Fartcoin/ }).first().click();
  await page.getByRole("button", { name: "4h", exact: true }).click();
  await page.getByRole("button", { name: /^Call Up on/ }).click({ timeout: 20_000 });
  await page.getByText(/^Call placed at/).waitFor({ timeout: 30_000 });

  await page.getByRole("complementary").getByRole("link", { name: /^Your wallet/ }).click();
  await page.getByRole("button", { name: "Withdraw", exact: true }).click();
  const to = page.getByLabel("To", { exact: true });
  const amount = page.getByLabel("Amount", { exact: true });
  await to.fill(deposit.toBase58());
  await page.getByText("That's this wallet's own address.").waitFor();
  await to.fill(wigMint.toBase58());
  await amount.fill("0.5");
  await page.getByRole("button", { name: "Withdraw SOL" }).click();
  await page.getByText(/belongs to a token or program/).waitFor();
  const friend = Keypair.generate().publicKey;
  await to.fill(friend.toBase58());
  await page.getByRole("button", { name: "Withdraw SOL" }).click();
  await page.getByText("Sent 0.5 SOL.").waitFor({ timeout: 20_000 });
  assert.equal(await connection.getBalance(friend), 5e8);
  await page.screenshot({ path: `${out}/withdraw.png`, fullPage: true });
  await page.getByRole("button", { name: "$WIG", exact: true }).click();
  await page.getByText("500 $WIG available").waitFor({ timeout: 20_000 });
  await page.getByRole("button", { name: "Max" }).click();
  await page.getByRole("button", { name: "Withdraw $WIG" }).click();
  await page.getByText("Sent 500 $WIG.").waitFor({ timeout: 20_000 });
  const got = await getOrCreateAssociatedTokenAccount(connection, admin, wigMint, friend);
  assert.equal(got.amount, 500_000_000n);
  // Max empties the wallet to exactly zero.
  await page.getByRole("button", { name: "SOL", exact: true }).click();
  await page.waitForTimeout(11_000);
  await page.getByRole("button", { name: "Max" }).click();
  await page.getByRole("button", { name: "Withdraw SOL" }).click();
  await page.getByText(/^Sent 1\..* SOL\.$/).waitFor({ timeout: 20_000 });
  assert.equal(await connection.getBalance(deposit), 0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${out}/wallet-mobile.png`, fullPage: true });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "mobile page overflows");
  await page.getByRole("main").getByRole("button", { name: "Sign out" }).click();
  await page.getByText(/^Sign in to see your wallet/).waitFor();
  assert.equal(await page.getByRole("dialog").count(), 0);
  console.log("EMAIL E2E PASSED");
} catch (e) {
  await page.screenshot({ path: `${out}/email-failure.png`, fullPage: true });
  throw e;
} finally {
  console.log(problems.length ? [...new Set(problems)].join("\n") : "no console errors");
  await browser.close();
}
