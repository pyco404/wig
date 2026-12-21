// Drives the UI in Chrome against `pnpm e2e --keep` in /keeper and a localnet build of the app on :3000.
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { getProgram, instructions } from "@wig/client";
import { chromium } from "playwright-core";

const out = process.env.SHOTS ?? "./e2e/shots";
mkdirSync(out, { recursive: true });
const URL = "http://localhost:3000";
const connection = new Connection("http://127.0.0.1:8899", "confirmed");
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const problems: string[] = [];
page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));

try {
  await page.goto(URL);
  await page.getByRole("heading", { name: /where's it going/i }).waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: /Fartcoin/ }).first().click();
  await page.locator("svg path").first().waitFor({ timeout: 30_000 });
  await page.screenshot({ path: `${out}/rounds.png`, fullPage: true });

  await page.getByRole("banner").getByRole("button", { name: "Connect wallet" }).click();
  await page.getByRole("button", { name: /Burner/ }).click();
  const wallet = page.getByRole("button", { name: /^Disconnect/ });
  await wallet.waitFor();
  const address = new PublicKey((await wallet.getAttribute("title"))!.split(" ")[0]);
  await connection.confirmTransaction(await connection.requestAirdrop(address, 10e9), "confirmed");

  await page.getByRole("button", { name: "↓ Down" }).click();
  await page.getByLabel("Stake", { exact: true }).fill("2.5");
  await page.getByRole("button", { name: "50%" }).click();
  await page.getByText("1.25 SOL").first().waitFor();
  // The balance refreshes on its own schedule, so wait for the airdrop to show.
  await page.getByText("10 SOL available").waitFor({ timeout: 30_000 });
  await page.screenshot({ path: `${out}/call.png`, fullPage: true });
  await page.getByRole("button", { name: /^Call Down on/ }).click();
  await page.getByText("You called").waitFor({ timeout: 20_000 });
  await page.getByRole("cell", { name: /you$/ }).waitFor({ timeout: 20_000 });
  assert((await connection.getBalance(address)) < 7.5e9, "stake left the wallet");
  await page.screenshot({ path: `${out}/called.png`, fullPage: true });

  // Client-side navigation keeps the in-memory burner wallet connected.
  for (const [name, file] of [["My calls", "calls"], ["Leaderboard", "leaderboard"], ["$WIG Boost", "boost"]] as const) {
    await page.getByRole("navigation").getByRole("link", { name }).click();
    await page.getByRole("heading", { level: 1, name }).waitFor();
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${out}/${file}.png`, fullPage: true });
  }

  // A whole 15s round: call Up in the UI, someone else calls Down, Up wins, claim in the UI.
  await page.getByRole("navigation").getByRole("link", { name: "Rounds" }).click();
  await page.getByRole("button", { name: /Fartcoin/ }).first().click();
  await page.getByRole("button", { name: "15s" }).click();
  const rival = Keypair.generate();
  await connection.confirmTransaction(await connection.requestAirdrop(rival.publicKey, 5e9), "confirmed");
  const program = getProgram(connection);
  const mine = async () =>
    (await program.account.position.all([{ memcmp: { offset: 40, bytes: address.toBase58() } }])).map((p) => p.account);
  for (let tries = 0; (await mine()).length < 2; tries++) {
    assert(tries < 5, "could not place a call in a 15s round");
    // Rounds open for 12 seconds, so wait for one with most of that left.
    await page.getByText(/calls close in\s*0m (0[7-9]|1\d)s/).waitFor({ timeout: 40_000 });
    await page.getByRole("button", { name: /^Call Up on/ }).click();
    await page.getByText("You called").waitFor({ timeout: 6000 }).catch(() => {});
  }
  const short = (await mine()).sort((a, b) => b.placedTs.cmp(a.placedTs))[0];
  const tx = new Transaction().add(await instructions(program).placeCall(rival.publicKey, short.round, "down", 1_000_000_000n, 100, null));
  tx.feePayer = rival.publicKey;
  tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
  tx.sign(rival);
  await connection.sendRawTransaction(tx.serialize());
  await page.getByText(/ends in\s*0m/).waitFor({ timeout: 30_000 }).catch(() => {});
  await page.getByRole("navigation").getByRole("link", { name: "My calls" }).click();
  // 1 SOL at the default 25% risk against 1 SOL at risk: 1 back, 1 won.
  await page.getByRole("button", { name: "Claim 2 SOL" }).click({ timeout: 45_000 });
  await page.getByText("Claimed", { exact: true }).waitFor({ timeout: 20_000 });
  await page.screenshot({ path: `${out}/claimed.png`, fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("navigation").getByRole("link", { name: "Rounds" }).click();
  await page.locator("svg path").first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/mobile.png`, fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert(overflow <= 0, `mobile page overflows by ${overflow}px`);
  const small = await page.evaluate(() =>
    [...document.querySelectorAll("button, nav a")].filter((b) => b.getBoundingClientRect().height < 43.5).map((b) => b.textContent));
  assert.deepEqual(small, [], "buttons under 44px");
  console.log("UI E2E PASSED");
} catch (e) {
  await page.screenshot({ path: `${out}/failure.png`, fullPage: true });
  throw e;
} finally {
  console.log(problems.length ? [...new Set(problems)].join("\n") : "no console errors");
  await browser.close();
}
