// Drives the UI in Chrome against `pnpm e2e --keep` in /keeper and a localnet build of the app (APP_URL, default :3000).
import { mkdirSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { callFilters, getProgram, pda } from "@wig/client";
import { getOrCreateAssociatedTokenAccount, mintTo } from "@solana/spl-token";
import { chromium } from "playwright-core";

const out = process.env.SHOTS ?? "./e2e/shots";
mkdirSync(out, { recursive: true });
const URL = process.env.APP_URL ?? "http://localhost:3000";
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
  await page.locator("main svg path").first().waitFor({ timeout: 30_000 });
  // The slider, once the keeper's odds are in.
  await page.getByLabel("Target").waitFor({ timeout: 30_000 });
  await page.screenshot({ path: `${out}/call.png`, fullPage: true });

  const sidebar = page.getByRole("complementary", { name: "Sidebar" });
  await sidebar.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: /Burner/ }).click();
  const wallet = sidebar.getByRole("link", { name: /^Your wallet/ });
  await wallet.waitFor();
  const address = new PublicKey((await wallet.getAttribute("title"))!.split(" ")[0]);
  await connection.confirmTransaction(await connection.requestAirdrop(address, 10e9), "confirmed");

  // Down within 2 hours, a few steps out on the slider: 0.5 SOL with half of it at risk.
  await page.getByRole("button", { name: "↓ Down to" }).click();
  await page.getByRole("button", { name: "2h", exact: true }).click();
  const slider = page.getByLabel("Target");
  await slider.focus();
  for (let i = 0; i < 300; i++) await page.keyboard.press("ArrowRight");
  await page.getByLabel("Stake", { exact: true }).fill("0.5");
  await page.getByRole("button", { name: "50%", exact: true }).click();
  const slip = page.getByRole("region", { name: "Call your shot" });
  await slip.locator("p", { hasText: /^If miss → keep\s*0\.25 SOL$/ }).waitFor();
  const odds = (await slip.locator("p", { hasText: /^Chance/ }).innerText()).replace(/\s+/g, " ");
  const [, chance, win] = /Chance (\d+)% · Win ([\d.]+)×/.exec(odds)!;
  assert(+chance >= 5 && +chance < 90 && +win > 1, odds);
  // 0.25 SOL at risk times the multiplier, less the 0.25 SOL it replaces. The multiplier shown is rounded.
  const hit = (await slip.locator("p", { hasText: /^If hit by/ }).innerText()).replace(/\s+/g, " ");
  const [, gain] = /^If hit by \d\d:\d\d → \+([\d.]+) SOL$/.exec(hit) ?? [];
  assert(gain && Math.abs(+gain - 0.25 * (+win - 1)) < 0.003, hit);
  // The balance refreshes on its own schedule, so wait for the airdrop to show.
  await page.getByText("10 SOL available").waitFor({ timeout: 30_000 });
  await page.screenshot({ path: `${out}/slip.png`, fullPage: true });
  await page.getByRole("button", { name: /^Call Down on/ }).click();
  await page.getByText(/^Call placed at [\d.]+×/).waitFor({ timeout: 30_000 });
  const program = getProgram(connection);
  const [mine] = await program.account.call.all([callFilters.user(address)]);
  assert(mine && "down" in mine.account.side && mine.account.deadlineTs.toNumber() - mine.account.placedTs.toNumber() === 7200, "call on chain");
  assert.equal(mine.account.stake.toString(), "500000000");
  assert((await connection.getBalance(address)) < 9.5e9, "stake left the wallet");
  // It shows under the token, with how far it has to go.
  await page.getByRole("heading", { name: /Your open calls on/ }).waitFor({ timeout: 20_000 });
  await page.getByRole("progressbar").first().waitFor();
  await page.screenshot({ path: `${out}/called.png`, fullPage: true });

  // Client-side navigation keeps the in-memory burner wallet connected.
  for (const [name, file] of [["My calls", "calls"], ["Leaderboard", "leaderboard"], ["Vault", "vault"], ["Wallet", "wallet"]] as const) {
    await page.getByRole("navigation").getByRole("link", { name, exact: true }).click();
    await page.getByRole("heading", { level: 1, name }).waitFor();
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${out}/${file}.png`, fullPage: true });
    if (name === "My calls") {
      await page.getByText(/Ends in\s*1h 5\dm/).waitFor();
      await page.getByRole("button", { name: "Share" }).first().click();
      await page.getByRole("dialog", { name: "Share your call" }).getByRole("link", { name: "Post on X" }).waitFor();
      await page.screenshot({ path: `${out}/share.png` });
      await page.getByRole("dialog", { name: "Share your call" }).getByRole("button", { name: "Close" }).click();
    }
    if (name === "Vault") {
      // The e2e vault holds 300 SOL, less what it has paid out net.
      await page.getByText("Open liability").waitFor();
      assert.match(await page.getByRole("region", { name: "Vault" }).innerText(), /Balance\s*30\d(\.\d+)? SOL/);
    }
    if (name === "Leaderboard") await page.getByRole("button", { name: "All time" }).click();
  }

  // Hold $WIG. The keeper posts it once it has been held for the short build's 12 second "24h".
  const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(process.env.ADMIN_KEY!, "utf8"))));
  const { wigMint } = await program.account.config.fetch(pda.config());
  const ata = await getOrCreateAssociatedTokenAccount(connection, admin, wigMint, address);
  await mintTo(connection, admin, wigMint, ata.address, admin, 1_000_000n * 1_000_000n);
  await page.getByText("In your wallet now").locator("..").getByText("1,000,000").waitFor({ timeout: 20_000 });
  await page.getByText("Counts for boost (24h low)").locator("..").getByText("1,000,000").waitFor({ timeout: 45_000 });
  await page.screenshot({ path: `${out}/holding.png`, fullPage: true });

  // Signing out closes everything; the dialog must not come back by itself.
  await wallet.click();
  await page.getByRole("main").getByRole("button", { name: "Sign out" }).click();
  await sidebar.getByRole("button", { name: "Sign in" }).waitFor();
  assert.equal(await page.getByRole("dialog").count(), 0);

  await page.setViewportSize({ width: 390, height: 844 });
  // Next's dev-mode badge sits over the phone nav; production builds don't have it.
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.getByRole("navigation").getByRole("link", { name: "Call", exact: true }).click();
  await page.locator("main svg path").first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/mobile.png`, fullPage: true });
  await page.getByRole("button", { name: "Call your shot" }).click();
  await page.getByRole("dialog", { name: "Your call" }).getByLabel("Target").waitFor();
  await page.screenshot({ path: `${out}/mobile-slip.png` });
  await page.getByRole("dialog", { name: "Your call" }).getByRole("button", { name: "Close" }).click();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert(overflow <= 0, `mobile page overflows by ${overflow}px`);
  const small = await page.evaluate(() =>
    [...document.querySelectorAll("button, nav a")].filter((b) => { if (b.matches(".before\\:-inset-y-1")) return false; const { height } = b.getBoundingClientRect(); return height > 0 && height < 43.5; }).map((b) => b.textContent));
  assert.deepEqual(small, [], "buttons under 44px");
  console.log("UI E2E PASSED");
} catch (e) {
  console.log("alerts on page:", await page.getByRole("alert").allInnerTexts());
  await page.screenshot({ path: `${out}/failure.png`, fullPage: true });
  throw e;
} finally {
  console.log(problems.length ? [...new Set(problems)].join("\n") : "no console errors");
  await browser.close();
}
