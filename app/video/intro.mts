// The 45-second intro for X. Run: npx tsx video/intro.mts [out.mp4]
import { callableLaunch, film, SITE, slide, titleCard, wait } from "./lib.mjs";

const out = process.argv[2] ?? "/home/pikoo/Desktop/wig-videos/wig-intro.mp4";
const pick = await callableLaunch();
console.log("calling on", pick.symbol, pick.mint);

const f = await film("intro");
const { page } = f;



await page.goto(SITE);
await page.getByRole("heading", { level: 1, name: /where's it going/i }).waitFor({ timeout: 60_000 });
await page.getByRole("button", { name: `Call it on $${pick.symbol}` }).click({ timeout: 60_000 });
await page.getByLabel("Target").waitFor({ timeout: 60_000 });
await page.evaluate(() => scrollTo(0, 0));
await wait(1500);
await f.card(titleCard({ logo: true, title: "wig.fun", sub: "Where's It Going?" }));
await wait(700);
await f.roll();

// 0–4.5: who we are.
await f.until(4.5);
await f.card(titleCard({ title: "New Solana tokens launch <em>every minute.</em>", sub: "Most people just watch them go." }));

// 4.5–9.5: the hook.
await f.until(9.5);
await f.card(null);
await f.caption("", "Now you can <em>call where they're going.</em>", "A live feed of new launches, 1 hour to 15 days old.");
const feed = page.getByRole("button", { name: /^Call it on/ });
await wait(900);
await f.point(feed.nth(0));
await f.point(feed.nth(2));
await f.ring(page.getByRole("group", { name: "Order" }));
await f.tap(page.getByRole("group", { name: "Order" }).getByRole("button", { name: "Hottest" }));
await wait(1400);
await f.tap(page.getByRole("group", { name: "Order" }).getByRole("button", { name: "Newest" }));
await f.ring(null);

// ~16: pick a launch.
await f.until(16);
await f.tap(page.getByRole("button", { name: `Call it on $${pick.symbol}` }));
await f.caption("", "Up or down. <em>How far.</em> By when.", `$${pick.symbol}, called live on devnet.`);
const target = page.getByLabel("Target");
await target.waitFor({ timeout: 30_000 });
await wait(600);
await f.tap(page.getByRole("group", { name: "Direction" }).getByRole("button", { name: "↑ Up to" }));
await f.tap(page.getByRole("group", { name: "Deadline" }).getByRole("button", { name: "4h", exact: true }));
await target.waitFor({ timeout: 30_000 });

// ~24: the further it goes.
await f.until(24);
await f.caption("", "The further it goes, <em>the more you win.</em>", "Pick a target. The chance and the payout are fixed when you call.");
const result = page.locator('[aria-live="polite"]').filter({ hasText: "Chance" });
await f.point(target);
await f.ring(result);
await slide(target, 0, 0.85, 3800);
await wait(700);
await slide(target, 0.85, 0.45, 1600);

// ~32: never lose more than at risk.
await f.until(32);
await f.ring(null);
await f.caption("", "You never lose more than <em>you put at risk.</em>", "Choose how much of your stake is on the line. The rest comes back either way.");
await f.tap(page.getByRole("button", { name: "25%", exact: true }));
await f.ring(result);
await wait(1500);
await f.tap(page.getByRole("button", { name: "75%", exact: true }));
await wait(1200);
await f.tap(page.getByRole("button", { name: "50%", exact: true }));

// 38.5–45: where to go.
await f.until(38.5);
await f.ring(null);
await f.caption("", null);
await f.pointerAway();
await f.card(titleCard({ logo: true, kicker: "Mainnet countdown is live", title: "trywig.fun", sub: "Play free on devnet now", url: "devnet.trywig.fun", handle: true }));
await f.until(45);

const seconds = await f.cut(out);
console.log(`${out}: ${seconds.toFixed(1)}s`, f.problems.length ? f.problems : "no page errors");
