// The 90-second "How it works" for X. Places one real 0.02 SOL call on devnet with WALLET.
// Run: WALLET=path/to/devnet-wallet.json npx tsx video/how.mts [out.mp4]
import { readFileSync } from "node:fs";
import { Connection, Keypair } from "@solana/web3.js";
import { callFilters, getProgram } from "@wig/client";
import { callableLaunch, film, SITE, slide, titleCard, wait } from "./lib.mjs";

const out = process.argv[2] ?? "/home/pikoo/Desktop/wig-videos/wig-how-it-works.mp4";
// A token the wallet has no open call on, so step 5's call is the first one shown.
const me = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(process.env.WALLET!, "utf8")))).publicKey;
const open = await getProgram(new Connection(process.env.RPC_URL ?? "https://api.devnet.solana.com", "confirmed"))
  .account.call.all([callFilters.user(me), callFilters.status("open")]);
const pick = await callableLaunch(open.map((c) => c.account.mint.toBase58()));
console.log("calling on", pick.symbol, pick.mint);

const f = await film("how", process.env.WALLET);
const { page } = f;
const step = (n: number) => `Step ${n} of 6`;

// Signed in and on the token before the camera rolls.
await page.goto(SITE);
await page.getByRole("heading", { level: 1, name: /where's it going/i }).waitFor({ timeout: 60_000 });
const sidebar = page.getByRole("complementary", { name: "Sidebar" });
await sidebar.getByRole("button", { name: "Sign in" }).click();
await page.getByRole("button", { name: "Devnet Wallet" }).click();
await sidebar.getByRole("link", { name: /^Your wallet/ }).waitFor({ timeout: 30_000 });
// Visit the vault and My calls first, so their data is already loaded when the camera gets there.
const nav = page.getByRole("navigation", { name: "Main" });
await nav.getByRole("link", { name: "Vault" }).click();
await page.locator('section[aria-label="Vault"]').filter({ hasText: /SOL/ }).waitFor({ timeout: 90_000 });
await nav.getByRole("link", { name: "My calls" }).click();
await page.getByRole("group", { name: "Calls to show" }).waitFor({ timeout: 30_000 });
await nav.getByRole("link", { name: "Call", exact: true }).click();
await page.getByRole("heading", { level: 1, name: /where's it going/i }).waitFor({ timeout: 30_000 });
await page.getByRole("button", { name: `Call it on $${pick.symbol}` }).click({ timeout: 60_000 });
await page.locator("input#target").waitFor({ timeout: 60_000 });
await page.getByLabel("Stake", { exact: true }).fill("0.02");
await page.evaluate(() => scrollTo(0, 0));
await wait(1500);
await f.card(titleCard({ logo: true, kicker: "wig.fun", title: "How it works", sub: "One call, from pick to payout. Filmed live on devnet." }));
await wait(700);
await f.roll();

// 1 · Pick a new launch (5–17).
await f.until(5);
await f.card(null);
await f.caption(step(1), "Pick a <em>new launch.</em>", "Tokens 1 hour to 15 days old, with real liquidity. Sort by newest or hottest.");
const order = page.getByRole("group", { name: "Order" });
await wait(900);
await f.ring(page.getByRole("group", { name: "Launchpad" }));
await f.point(page.getByRole("group", { name: "Launchpad" }).getByRole("button").nth(1));
await wait(1200);
await f.ring(order);
await f.tap(order.getByRole("button", { name: "Hottest" }));
await wait(1600);
await f.tap(order.getByRole("button", { name: "Newest" }));
await f.ring(null);
await f.tap(page.getByRole("button", { name: `Call it on $${pick.symbol}` }));

// 2 · Direction and deadline (17–30).
await f.until(17);
await f.caption(step(2), "Call it <em>Up or Down,</em> and pick a deadline.", "From 1 hour to 24 hours.");
const direction = page.getByRole("group", { name: "Direction" });
const deadline = page.getByRole("group", { name: "Deadline" });
await f.ring(direction);
await f.tap(direction.getByRole("button", { name: "↓ Down to" }));
await wait(900);
await f.tap(direction.getByRole("button", { name: "↑ Up to" }));
await f.ring(deadline);
for (const h of ["1h", "12h", "4h"]) {
  await f.tap(deadline.getByRole("button", { name: h, exact: true }));
  await wait(500);
}
await f.ring(null);
const target = page.locator("input#target");
await target.waitFor({ timeout: 30_000 });

// 3 · Target (30–44).
await f.until(30);
await f.caption(step(3), "Set your <em>target.</em>", "Closer is likelier. Further pays more. Your odds are locked when you call.");
const result = page.locator('[aria-live="polite"]').filter({ hasText: "Chance" });
await f.point(target);
await f.ring(result);
await slide(target, 0, 0.8, 4200);
await wait(900);
await slide(target, 0.8, 0.3, 2400);
await wait(600);

// 4 · Stake and risk (44–57).
await f.until(44);
await f.ring(null);
await f.caption(step(4), "Choose your <em>stake and risk.</em>", "Only the part at risk can be lost. The rest comes back either way.");
await f.ring(page.getByLabel("Stake", { exact: true }));
await f.point(page.getByLabel("Stake", { exact: true }));
await wait(1200);
await f.tap(page.getByRole("button", { name: "25%", exact: true }));
await f.ring(result);
await wait(1800);
await f.tap(page.getByRole("button", { name: "50%", exact: true }));
await wait(1500);

// 5 · Place it (57–70).
await f.until(57);
await f.ring(null);
await f.caption(step(5), "Place the call.", "Approve it in your wallet. The call and its odds are recorded on-chain.");
await f.tap(page.getByRole("button", { name: /^Call Up on/ }));
try {
  await page.getByText(/^Call placed at/).waitFor({ timeout: 60_000 });
} catch (e) {
  await page.screenshot({ path: "/tmp/claude-1000/s/175009773189/scratchpad/how-failed.png" });
  console.log("slip says:", (await page.getByRole("region", { name: "Call your shot" }).innerText().catch(() => "")).split("\n").slice(-6).join(" | "));
  throw e;
}
await page.getByRole("progressbar").first().waitFor({ timeout: 45_000 });
await wait(500);
await f.ring(page.locator("li").filter({ has: page.getByRole("progressbar") }).first());
await f.pointerAway();

// 6 · Paid automatically (70–82).
await f.until(70);
await f.ring(null);
await f.caption(step(6), "Get paid <em>automatically.</em>", "Hit when the 5-minute average price reaches your target before the deadline. Winnings land in your wallet.");
await f.tap(page.getByRole("navigation").getByRole("link", { name: "My calls" }));
await page.getByRole("group", { name: "Calls to show" }).waitFor({ timeout: 30_000 });
await wait(700);
await f.tap(page.getByRole("group", { name: "Calls to show" }).getByRole("button", { name: "Finished" }));
const won = page.locator("li").filter({ hasText: /Hit at/ }).first();
await won.waitFor({ timeout: 45_000 });
await wait(400);
await f.ring(won);
await f.pointerAway();

// The vault is public (81–85).
await f.until(81);
await f.ring(null);
await f.caption("", "Every SOL in the vault is <em>public.</em>", "Its balance, its limits and every deposit and withdrawal are on-chain.");
await f.tap(page.getByRole("navigation").getByRole("link", { name: "Vault" }));
const vault = page.locator('section[aria-label="Vault"]');
await vault.filter({ hasText: /SOL/ }).waitFor({ timeout: 30_000 });
await wait(400);
// The balance card: the vault's other figures swing a lot while it has only a few settled calls.
await f.ring(vault.locator(":scope > *").first());
await f.pointerAway();

// 85–90: where to go.
await f.until(85);
await f.ring(null);
await f.caption("", null);
await f.card(titleCard({ logo: true, kicker: "Play free on devnet now", title: "devnet.trywig.fun", sub: "Mainnet countdown is live", url: "trywig.fun", handle: true }));
await f.until(90);

const seconds = await f.cut(out);
console.log(`${out}: ${seconds.toFixed(1)}s`, f.problems.length ? f.problems : "no page errors");
