// Checks the phone layout, list tabs and launchpad chips. Needs the app on :3000 with a keeper behind it, on any cluster.
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { chromium, type Page } from "playwright-core";

const out = process.env.SHOTS ?? "./e2e/shots";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const URL = process.env.APP_URL ?? "http://localhost:3000";

async function open(width: number, height: number) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.on("pageerror", (e) => { throw new Error(`page error at ${width}px: ${e.message}`); });
  await page.goto(URL);
  // Next's dev-mode badge sits over the phone nav; production builds don't have it.
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.getByRole("heading", { level: 1, name: /\$\w+(?!…).* where's it going/i }).waitFor({ timeout: 45_000 });
  await page.locator("section#token svg path").first().waitFor({ timeout: 30_000 });
  return { page };
}
const box = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!;
const smallest = (page: Page) => page.evaluate(() => Math.min(...[...document.querySelectorAll("body *")]
  .filter((e) => e.getClientRects().length && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())).map((e) => parseFloat(getComputedStyle(e).fontSize))));
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const round = (page: Page) => page.locator("section#token");
const clearOfBars = async (page: Page, bar: string) => {
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(300);
  const end = await page.evaluate(() => Math.max(...[...document.querySelectorAll("main .panel")].map((e) => e.getBoundingClientRect().bottom)));
  assert(end < (await box(page, bar)).y, `content ends behind ${bar}`);
};

async function layout(width: number, height: number) {
  const { page } = await open(width, height);
  const shot = (name: string) => page.screenshot({ path: `${out}/mobile-${width}-${name}.png` });
  assert.match((await page.locator('meta[name="viewport"]').getAttribute("content"))!, /width=device-width, initial-scale=1/);
  assert.equal(await page.evaluate(() => innerWidth), width);
  assert.equal(await page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize)), 16);
  assert.deepEqual([(await box(page, "header")).height, (await box(page, "header img")).height, (await box(page, "header button")).height], [56, 36, 36]);

  // The list: five rows, nothing scrolling inside.
  const list = page.locator('section:has(input[type="search"]) ul');
  assert.equal(await list.locator("li:visible").count(), 5);
  assert(await list.evaluate((e) => e.scrollHeight <= e.clientHeight + 1 && getComputedStyle(e).overflowY === "visible"), "list scrolls inside");
  await page.locator("main img").nth(4).evaluate((i: HTMLImageElement) => i.complete || new Promise((r) => { i.onload = i.onerror = r; }));
  await shot("top");

  await round(page).evaluate((e) => scrollTo(0, e.getBoundingClientRect().top + scrollY - 16));
  await shot("chart");
  assert((await smallest(page)) >= 12, "text under 12px");
  assert((await overflow(page)) <= 0, "overflows sideways");
  await clearOfBars(page, ".call-bar button");
  await shot("bottom");

  // The bet slip, on SOL: a new token may be too young to call.
  await page.getByRole("group", { name: "Token type" }).getByRole("button", { name: "More" }).tap();
  await page.locator("li:visible").getByText("$SOL", { exact: true }).tap();
  await page.getByRole("heading", { level: 1, name: /\$SOL where/ }).waitFor();
  const button = page.getByRole("button", { name: "Call your shot" });
  const [b, nav] = [(await button.boundingBox())!, await box(page, ".mobile-bar nav")];
  assert(b.height >= 44 && b.y + b.height <= nav.y - 8, "the button sits above the nav");
  await button.tap();
  const sheet = page.getByRole("dialog", { name: "Your call" });
  await sheet.waitFor();
  assert(!(await page.locator(".mobile-bar").isVisible()) && !(await page.locator(".call-bar").isVisible()));
  const s = (await sheet.boundingBox())!;
  assert.deepEqual([s.x, s.width, Math.round(s.y + s.height)], [0, width, height]);
  await sheet.getByLabel("Target").waitFor({ timeout: 30_000 });
  await sheet.getByRole("button", { name: "↓ Down to" }).tap();
  await sheet.getByRole("button", { name: "6h", exact: true }).tap();
  await sheet.getByRole("button", { name: "50%", exact: true }).tap();
  await sheet.getByLabel("Stake", { exact: true }).fill("0.04");
  await sheet.locator("p", { hasText: /^If miss → keep\s*0\.02 SOL$/ }).waitFor();
  await sheet.locator("p", { hasText: /^Chance\s*\d+%\s*·\s*Win\s*[\d.]+×$/ }).waitFor();
  assert((await smallest(page)) >= 12, "text under 12px in the sheet");
  const go = (await sheet.getByRole("button", { name: /^(Sign in|Call )/ }).boundingBox())!;
  assert(go.y + go.height <= height, "the main button is off the screen");
  await shot("sheet");
  await sheet.getByRole("button", { name: "Close" }).tap();
  assert(await page.locator(".mobile-bar").isVisible());
  await button.tap();
  assert.equal(await sheet.getByRole("button", { name: "↓ Down to" }).getAttribute("aria-pressed"), "true", "the sheet forgot its choices");
  assert.equal(await sheet.getByRole("button", { name: "6h", exact: true }).getAttribute("aria-pressed"), "true", "the sheet forgot the deadline");
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Call it on $SOL" }).tap();
  await sheet.getByLabel("Target").waitFor({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });

  // Every token on its own page. Picking one shows it.
  await page.getByRole("group", { name: "Token type" }).getByRole("button", { name: "New launches" }).tap();
  await page.waitForURL((u) => !u.search.includes("tab="));
  await page.getByRole("link", { name: "See all tokens" }).tap();
  await page.waitForURL("**/tokens");
  await page.getByRole("heading", { name: "New launches" }).waitFor();
  const rows = page.getByRole("listitem");
  await rows.nth(5).waitFor();
  assert.equal(await page.locator(".call-bar").count(), 0, "call button on the token page");
  assert.equal(await page.locator('.mobile-bar [aria-current="page"]').getAttribute("aria-label"), "Call");
  await shot("tokens");
  await clearOfBars(page, ".mobile-bar nav");
  assert((await overflow(page)) <= 0, "the token page overflows sideways");
  const name = (await rows.nth(5).locator("button span.font-medium").innerText()).trim().replace(/^\$/, "");
  await rows.nth(5).getByRole("button").first().tap();
  await page.waitForURL("**/#token");
  const title = page.getByRole("heading", { level: 1 });
  await title.filter({ hasText: `$${name}` }).waitFor();
  await page.waitForFunction(() => { const r = document.querySelector("h1")!.getBoundingClientRect(); return r.top >= 0 && r.bottom < innerHeight; }, null, { timeout: 5000 });
  await page.close();
}

/** Tabs filter the list, live in the URL and survive a reload, the full page and a pick. */
async function tabs(width: number, height: number) {
  const { page } = await open(width, height);
  const group = page.getByRole("group", { name: "Token type" });
  const tab = (name: string) => group.getByRole("button", { name });
  const names = () => page.locator('section:has(input[type="search"]) li:visible button span.font-medium').allInnerTexts().then((all) => all.map((n) => n.replace(/^\$/, "")));
  const current = async (name: string) => assert.equal(await tab(name).getAttribute("aria-pressed"), "true", `${name} isn't selected`);
  await current("New launches");
  const fresh = await names();
  assert(!fresh.includes("SOL"), `new launches: ${fresh}`);
  // Newest or hottest first, kept in the URL.
  const order = page.getByRole("group", { name: "Order" });
  await order.getByRole("button", { name: /^Hottest/ }).click();
  await page.waitForURL("**/?sort=hot");
  assert.equal(await order.getByRole("button", { name: /^Hottest/ }).getAttribute("aria-pressed"), "true");
  await page.reload();
  await page.locator('section:has(input[type="search"]) li').first().waitFor({ timeout: 30_000 });
  assert.equal(await order.getByRole("button", { name: /^Hottest/ }).getAttribute("aria-pressed"), "true", "a reload forgot the order");
  await order.getByRole("button", { name: "Newest" }).click();
  await page.waitForURL((u) => !u.search.includes("sort="));
  // Majors and established tokens are under More, majors first.
  await tab("More").click();
  await page.waitForURL("**/?tab=more");
  await page.getByRole("heading", { level: 1, name: /\$(SOL|WBTC|cbBTC|WETH|ETH) where/ }).waitFor();
  const more = await names();
  assert(more.includes("SOL") && !more.some((n) => fresh.includes(n)), `more: ${more}; new: ${fresh}`);
  assert.equal(await order.count(), 0, "More has no order to pick");
  await page.screenshot({ path: `${out}/tabs-${width}-more.png` });
  await page.reload();
  await page.locator('section:has(input[type="search"]) li').first().waitFor({ timeout: 30_000 });
  await current("More");
  // Old links to Established and Majors land on More.
  await page.goto(`${URL}/?tab=established`);
  await page.locator('section:has(input[type="search"]) li').first().waitFor({ timeout: 30_000 });
  await current("More");
  assert((await overflow(page)) <= 0, "tabs overflow sideways");
  // Searching looks through every tab.
  await page.getByRole("searchbox").first().fill("SOL");
  await page.locator("li:visible").getByText("$SOL", { exact: true }).waitFor();
  await tab("More").click();
  assert.equal(await page.getByRole("searchbox").first().inputValue(), "");
  if (width < 1280) {
    await page.getByRole("link", { name: "See all tokens" }).click();
    await page.waitForURL("**/tokens?tab=more");
    await current("More");
    await page.getByRole("listitem").nth(5).getByRole("button").first().click();
    await page.waitForURL("**/?tab=more#token");
    await current("More");
  }
  await page.close();
}

/** Every kind of token offers the same six deadlines, and the chosen one is kept across tabs. */
async function deadlines(width: number, height: number) {
  const { page } = await open(width, height);
  const group = page.getByRole("group", { name: "Deadline" }).first();
  await group.waitFor();
  const chosen = group.locator('[aria-pressed="true"]');
  await group.getByRole("button", { name: "12h", exact: true }).click();
  for (const tab of ["More", "New launches"]) {
    await page.getByRole("group", { name: "Token type" }).getByRole("button", { name: tab }).click();
    await page.waitForTimeout(500);
    assert.equal((await group.getByRole("button").allInnerTexts()).join(" "), "1h 2h 4h 6h 12h 24h", tab);
    assert.equal(await chosen.innerText(), "12h", `${tab} forgot the deadline`);
    await page.screenshot({ path: `${out}/deadline-${tab.toLowerCase().replace(" ", "-")}-${width}.png` });
  }
  assert((await overflow(page)) <= 0, "deadline chips overflow sideways");
  await page.close();
}

/** Launchpad chips filter the new launches, live in the URL, and every row and round says where the token came from and how old it is. */
async function launchpads(width: number, height: number) {
  const { page } = await open(width, height);
  await page.goto(`${URL}/`);
  const chips = page.getByRole("group", { name: "Launchpad" });
  await chips.waitFor({ timeout: 30_000 });
  const labels = await chips.getByRole("button").allInnerTexts();
  assert(labels[0] === "All" && labels.length > 2, `chips: ${labels}`);
  assert.equal(await chips.getByRole("button", { name: "All" }).getAttribute("aria-pressed"), "true");
  const label = labels.find((l) => l !== "All" && l !== "Other")!;
  await chips.getByRole("button", { name: label, exact: true }).click();
  await page.waitForURL(/\?launchpad=[a-z-]+$/);
  // The URL changes just before the list does.
  await chips.locator('[aria-pressed="true"]').getByText(label, { exact: true }).waitFor();
  const rows = page.locator('section:has(input[type="search"]) li:visible');
  for (const text of await rows.allInnerTexts()) assert.match(text, new RegExp(`${label.replaceAll(".", "\\.")}\\s*· \\d+[mhd] old\\s*MC \\$[\\d.]+[KMB]? · Liq \\$[\\s\\S]*Call it`));
  const origin = round(page).getByText(`Launched on ${label}`);
  await origin.waitFor();
  assert.match(await round(page).innerText(), /paired with \S+/);
  // Icons that never load at their full size time out here.
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('img[src^="/launchpads/"]')].every((i) => i.naturalWidth === 48), null, { timeout: 10_000 });
  await page.screenshot({ path: `${out}/pads-${width}.png` });
  await round(page).evaluate((e) => scrollTo(0, e.getBoundingClientRect().top + scrollY - 16));
  await page.screenshot({ path: `${out}/pads-${width}-round.png` });
  assert((await overflow(page)) <= 0, "chips overflow sideways");
  assert((await smallest(page)) >= 12, "text under 12px");
  await page.reload();
  await chips.waitFor({ timeout: 30_000 });
  assert.equal(await chips.getByRole("button", { name: label, exact: true }).getAttribute("aria-pressed"), "true", "a reload forgot the launchpad");
  // Another tab starts unfiltered, and majors have no launchpads.
  await page.getByRole("group", { name: "Token type" }).getByRole("button", { name: "More" }).click();
  await page.waitForURL("**/?tab=more");
  await page.locator("li:visible").getByText("$SOL", { exact: true }).waitFor();
  assert.equal(await chips.count(), 0);
  assert.equal(await rows.getByText(/paired with/).count(), 0);
  await page.getByRole("heading", { level: 1, name: /\$SOL where/ }).waitFor();
  assert.equal(await round(page).getByText(/Launched on|paired with/i).count(), 0);
  await page.goto(`${URL}/tokens?launchpad=nonsense`);
  await page.getByText("No new launches pass the filters right now").waitFor({ timeout: 30_000 });
  await chips.getByRole("button", { name: "All" }).click();
  await page.getByRole("listitem").nth(5).waitFor();
  await page.close();
}

try {
  const results = await Promise.allSettled([layout(375, 667), layout(390, 844), tabs(375, 667), tabs(390, 844), tabs(1280, 900),
    launchpads(375, 667), launchpads(390, 844), launchpads(1280, 900), deadlines(1280, 900)]);
  const failed = results.filter((r) => r.status === "rejected");
  for (const f of failed) console.error(f.reason);
  assert.equal(failed.length, 0);
  console.log("MOBILE E2E PASSED");
} finally {
  await browser.close();
}
