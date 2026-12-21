// Checks the phone layout. Needs only the app on :3000, on any cluster with open rounds.
// Calls and RPC failures are faked by editing the RPC's answers in the browser, so nothing is sent on-chain.
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import { idl } from "@wig/client";
import { chromium, type Page, type Route } from "playwright-core";

const out = process.env.SHOTS ?? "./e2e/shots";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const SOL = 1_000_000_000n;
type Row = { account: { data: [string, string] }; pubkey: string };
type Fake = { up?: bigint; down?: bigint; callers?: "ok" | "busy" | "hang" };

const disc = Buffer.from(idl.accounts.find((a) => /^position$/i.test(a.name))!.discriminator);
function position(round: string, side: number, stake: bigint, risk: number): Row {
  const d = Buffer.alloc(8 + 32 + 32 + 1 + 5 * 8 + 1 + 8 + 5 + 8);
  disc.copy(d);
  Keypair.generate().publicKey.toBuffer().copy(d, 40);
  d.writeBigUInt64LE(stake, 73);
  d.writeBigUInt64LE((stake * BigInt(risk)) / 100n, 81);
  d[122] = side; // boost_epoch None at 113, placed_ts at 114
  d[123] = risk;
  return { account: { data: [d.toString("base64"), "base64"], ...{ executable: false, lamports: 1, owner: idl.address, rentEpoch: 0, space: d.length } }, pubkey: round };
}

const RPC = process.env.RPC_URL ?? "https://api.devnet.solana.com";
/** The rounds are fetched once and shared, to stay inside a public RPC's limits. */
async function load(): Promise<Row[]> {
  const bytes = Buffer.from(idl.accounts.find((x) => /^round$/i.test(x.name))!.discriminator).toString("base64");
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getProgramAccounts", params: [idl.address, { encoding: "base64", filters: [{ memcmp: { offset: 0, bytes, encoding: "base64" } }] }] });
  for (let i = 0; i < 12; i++) {
    const res = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as { result?: Row[] } | null;
    if (json?.result) return json.result;
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error("The RPC keeps refusing to list rounds");
}
const rounds = await load();

async function open(width: number, height: number, fake: Fake = {}) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.on("pageerror", (e) => { throw new Error(`page error at ${width}px: ${e.message}`); });
  const state = { ...fake };
  if (fake.callers) {
    const reply = async (route: Route) => {
      const req = route.request().postDataJSON() as { id: unknown; method: string; params: [string, { filters?: { memcmp?: { bytes: string } }[] }] };
      if (req.method !== "getProgramAccounts") return route.continue();
      if (req.params[1].filters!.length > 1) {
        if (state.callers === "hang") return;
        if (state.callers === "busy") return route.fulfill({ status: 429, body: "Too many requests" });
        const rows = [position("11111111111111111111111111111111", 0, 4n * SOL, 50), position("11111111111111111111111111111111", 0, 2n * SOL, 25), position("11111111111111111111111111111111", 1, SOL, 75)];
        return route.fulfill({ json: { jsonrpc: "2.0", id: req.id, result: rows } });
      }
      const result = structuredClone(rounds);
      for (const r of result) {
        const d = Buffer.from(r.account.data[0], "base64");
        if (d[40] !== 0) continue;
        d.writeBigUInt64LE(state.up ?? 0n, 153);
        d.writeBigUInt64LE(state.down ?? 0n, 161);
        d.writeUInt32LE(state.up ? 2 : 0, 185);
        d.writeUInt32LE(state.down ? 1 : 0, 189);
        d.writeUInt16LE(10_000, 201); // the most is won at +100%
        d.writeUInt16LE(100, 216); // 1% fee; boost_epoch is None at 213
        r.account.data[0] = d.toString("base64");
      }
      return route.fulfill({ json: { jsonrpc: "2.0", id: req.id, result } });
    };
    await page.route((u) => u.hostname === "api.devnet.solana.com" || u.port === "8899", reply);
  }
  await page.goto("http://localhost:3000");
  await page.getByRole("heading", { level: 1, name: /\$\w+(?!…).* where's it going/i }).waitFor({ timeout: 45_000 });
  await page.locator("section:has(#round) h3").waitFor({ timeout: 30_000 });
  return { page, state };
}
const box = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!;
const smallest = (page: Page) => page.evaluate(() => Math.min(...[...document.querySelectorAll("body *")]
  .filter((e) => e.getClientRects().length && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())).map((e) => parseFloat(getComputedStyle(e).fontSize))));
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const round = (page: Page) => page.locator("section:has(#round)");
const clearOfBars = async (page: Page, bar: string) => {
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(300);
  const end = await page.evaluate(() => Math.max(...[...document.querySelectorAll("main .panel")].map((e) => e.getBoundingClientRect().bottom)));
  assert(end < (await box(page, bar)).y, `content ends behind ${bar}`);
};

async function layout(width: number, height: number) {
  const { page } = await open(width, height, { callers: "ok" });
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

  // An empty pool.
  await round(page).getByText("No calls yet — be first").waitFor();
  await round(page).getByText("No callers yet").waitFor();
  assert.equal(await round(page).getByText(/pays/).count(), 0, "shows payouts without both sides");
  await round(page).evaluate((e) => scrollTo(0, e.getBoundingClientRect().top + scrollY - 16));
  await shot("round");
  assert((await smallest(page)) >= 12, "text under 12px");
  assert((await overflow(page)) <= 0, "overflows sideways");
  await clearOfBars(page, ".call-bar button");
  await shot("bottom");

  // The bet slip.
  const button = page.getByRole("button", { name: "Make a call" });
  const [b, nav] = [(await button.boundingBox())!, await box(page, ".mobile-bar nav")];
  assert(b.height >= 44 && b.y + b.height <= nav.y - 8, "the button sits above the nav");
  await button.tap();
  const sheet = page.getByRole("dialog", { name: "Your call" });
  await sheet.waitFor();
  assert(!(await page.locator(".mobile-bar").isVisible()) && !(await page.locator(".call-bar").isVisible()));
  const s = (await sheet.boundingBox())!;
  assert.deepEqual([s.x, s.width, Math.round(s.y + s.height)], [0, width, height]);
  await sheet.getByRole("button", { name: "↓ Down" }).tap();
  await sheet.getByRole("button", { name: "50%" }).tap();
  await sheet.getByText("0.5 SOL").first().waitFor();
  assert((await smallest(page)) >= 12, "text under 12px in the sheet");
  const go = (await sheet.getByRole("button", { name: /^(Sign in|Call )/ }).boundingBox())!;
  assert(go.y + go.height <= height, "the main button is off the screen");
  await shot("sheet");
  await sheet.getByRole("button", { name: "Close" }).tap();
  assert(await page.locator(".mobile-bar").isVisible());
  await button.tap();
  assert.equal(await sheet.getByRole("button", { name: "↓ Down" }).getAttribute("aria-pressed"), "true", "the sheet forgot its choices");
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });

  // Every token on its own page. Picking one goes to its round.
  await page.getByRole("link", { name: "See all tokens" }).tap();
  await page.waitForURL("**/tokens");
  await page.getByRole("heading", { name: "All tokens" }).waitFor();
  const rows = page.getByRole("listitem");
  await rows.nth(5).waitFor();
  assert.equal(await page.locator(".call-bar").count(), 0, "call button on the token page");
  assert.equal(await page.locator('.mobile-bar [aria-current="page"]').getAttribute("aria-label"), "Rounds");
  await shot("tokens");
  await clearOfBars(page, ".mobile-bar nav");
  assert((await overflow(page)) <= 0, "the token page overflows sideways");
  const name = (await rows.nth(5).locator("button span.font-medium").innerText()).trim().replace(/^\$/, "");
  await rows.nth(5).getByRole("button").tap();
  await page.waitForURL("**/#token");
  const title = page.getByRole("heading", { level: 1 });
  await title.filter({ hasText: `$${name}` }).waitFor();
  await page.waitForFunction(() => { const r = document.querySelector("h1")!.getBoundingClientRect(); return r.top >= 0 && r.bottom < innerHeight; }, null, { timeout: 5000 });
  await page.close();
}

async function pools(width: number, height: number) {
  const { page } = await open(width, height, { up: 2n * SOL + SOL / 2n, down: 3n * SOL / 4n, callers: "ok" });
  await round(page).getByText(/Down pays up to/).waitFor();
  // 2.5 / 0.75 is 3.33 before the fee.
  assert.match(await round(page).locator("dl").innerText(), /Down pays up to \+3\.3 SOL/);
  assert.equal(await round(page).locator("tbody tr").count(), 3);
  assert((await overflow(page)) <= 0, "overflows sideways with callers");
  await round(page).evaluate((e) => scrollTo(0, e.getBoundingClientRect().top + scrollY - 16));
  await page.screenshot({ path: `${out}/mobile-${width}-callers.png` });
  await page.getByRole("button", { name: "Make a call" }).tap();
  const sheet = page.getByRole("dialog", { name: "Your call" });
  await sheet.getByRole("button", { name: "↓ Down" }).tap();
  await sheet.getByRole("button", { name: "50%" }).tap();
  // 0.5 * 2.5 / (0.75 + 0.5) is 1 SOL before the fee.
  await sheet.getByText("+0.99 SOL").waitFor();
  // ln(0.75) / ln(0.5) is 0.415.
  const terms = (await sheet.locator("dl").innerText()).replace(/\s+/g, " ");
  assert.match(terms, /At -25% \+0\.411 SOL At cap \(-50%\) \+0\.99 SOL/);
  await sheet.getByRole("button", { name: "↑ Up" }).tap();
  await sheet.getByText(/At cap \(\+100%\)/).waitFor();
  assert.match((await sheet.locator("dl").innerText()).replace(/\s+/g, " "), /At \+25% /);
  await sheet.getByRole("button", { name: "↓ Down" }).tap();
  await sheet.getByText("The further it goes, the more you win.").waitFor();
  await sheet.getByText("Max win at +100% / -50%").waitFor();
  await sheet.getByText("1% of winnings goes to the $WIG boost pot").waitFor();
  await page.screenshot({ path: `${out}/mobile-${width}-fee.png` });
  await page.close();
  const one = (await open(width, height, { up: SOL, callers: "ok" })).page;
  await round(one).getByText(/↑ Up · 1 SOL/).waitFor();
  assert.equal(await round(one).getByText(/pays/).count(), 0, "shows payouts without both sides");
  assert.equal(await round(one).getByText("No calls yet — be first").count(), 0, "says no calls with one side called");
  await one.close();
}

/** Tabs filter the list, live in the URL and survive a reload, the full page and a pick. */
async function tabs(width: number, height: number) {
  const { page } = await open(width, height, { callers: "ok" });
  const group = page.getByRole("group", { name: "Token type" });
  const tab = (name: string) => group.getByRole("button", { name });
  const names = () => page.locator('section:has(input[type="search"]) li:visible button span.font-medium').allInnerTexts().then((all) => all.map((n) => n.replace(/^\$/, "")));
  const current = async (name: string) => assert.equal(await tab(name).getAttribute("aria-pressed"), "true", `${name} isn't selected`);
  await current("New");
  const fresh = await names();
  await tab("Majors").click();
  await page.waitForURL("**/?tab=majors");
  await page.getByRole("heading", { level: 1, name: /\$(SOL|WBTC|cbBTC|WETH|ETH) where/ }).waitFor();
  const majors = await names();
  assert(majors.includes("SOL") && !majors.some((n) => fresh.includes(n)), `majors: ${majors}; new: ${fresh}`);
  await page.screenshot({ path: `${out}/tabs-${width}-majors.png` });
  await page.reload();
  await page.locator('section:has(input[type="search"]) li').first().waitFor({ timeout: 30_000 });
  await current("Majors");
  await tab("Established").click();
  await page.waitForURL("**/?tab=established");
  await page.waitForTimeout(500);
  const old = await names();
  assert(old.length >= 5 && !old.includes("SOL"), `established: ${old}`);
  await page.screenshot({ path: `${out}/tabs-${width}-established.png` });
  assert((await overflow(page)) <= 0, "tabs overflow sideways");
  // Searching looks through every tab.
  await page.getByRole("searchbox").first().fill("SOL");
  await page.locator("li:visible").getByText("$SOL", { exact: true }).waitFor();
  await tab("Established").click();
  assert.equal(await page.getByRole("searchbox").first().inputValue(), "");
  if (width < 1280) {
    await page.getByRole("link", { name: "See all tokens" }).click();
    await page.waitForURL("**/tokens?tab=established");
    await current("Established");
    await page.getByRole("listitem").nth(5).getByRole("button").click();
    await page.waitForURL("**/?tab=established#token");
    await current("Established");
  }
  await page.close();
}

/** Each kind of token offers its own expiries, and the chosen one is kept where it exists. */
async function expiries(width: number, height: number) {
  const { page } = await open(width, height, { callers: "ok" });
  const tabs = page.getByRole("group", { name: "Expiry" }).getByRole("button");
  const chosen = page.getByRole("group", { name: "Expiry" }).locator('[aria-pressed="true"]');
  for (const [tab, wanted] of [["Majors", "1h 4h 24h 7d"], ["Established", "1h 4h 24h"], ["New", "15m 1h 4h"]]) {
    await page.getByRole("group", { name: "Token type" }).getByRole("button", { name: tab }).click();
    await page.waitForFunction((w) => [...document.querySelectorAll('[aria-label="Expiry"] button')].map((b) => b.textContent).join(" ") === w, wanted, { timeout: 15_000 })
      .catch(async () => assert.fail(`${tab}: ${await tabs.allInnerTexts()}`));
    assert.equal(await chosen.innerText(), "4h", `${tab} fell back to the wrong expiry`);
    await tabs.last().click();
    if (tab !== "New") assert.notEqual(await chosen.innerText(), "4h");
    await page.screenshot({ path: `${out}/expiry-${tab.toLowerCase()}-${width}.png` });
  }
  assert((await overflow(page)) <= 0, "expiry tabs overflow sideways");
}

/** Launchpad chips combine with the tabs, live in the URL, and every row and round says where the token came from. */
async function launchpads(width: number, height: number) {
  const { page } = await open(width, height, { callers: "ok" });
  await page.goto("http://localhost:3000/?tab=established");
  const chips = page.getByRole("group", { name: "Launchpad" });
  await chips.waitFor({ timeout: 30_000 });
  const labels = await chips.getByRole("button").allInnerTexts();
  assert(labels[0] === "All" && labels.length > 2, `chips: ${labels}`);
  assert.equal(await chips.getByRole("button", { name: "All" }).getAttribute("aria-pressed"), "true");
  const label = labels.find((l) => l !== "All" && l !== "Other")!;
  await chips.getByRole("button", { name: label, exact: true }).click();
  await page.waitForURL(/\?tab=established&launchpad=[a-z-]+$/);
  // The URL changes just before the list does.
  await chips.locator('[aria-pressed="true"]').getByText(label, { exact: true }).waitFor();
  const rows = page.locator('section:has(input[type="search"]) li:visible');
  for (const text of await rows.allInnerTexts()) assert.match(text, new RegExp(`${label.replaceAll(".", "\\.")}\\s*· [\\s\\S]*paired with \\S+ · \\$`));
  const cut = await rows.locator(".pair").evaluateAll((all) => all.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent));
  assert.deepEqual(cut, [], "the pair is cut off");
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
  await page.getByRole("group", { name: "Token type" }).getByRole("button", { name: "Majors" }).click();
  await page.waitForURL("**/?tab=majors");
  await page.locator("li:visible").getByText("$SOL", { exact: true }).waitFor();
  assert.equal(await chips.count(), 0);
  assert.equal(await rows.getByText(/paired with/).count(), 0);
  await round(page).getByText(/\$SOL · /).first().waitFor();
  assert.equal(await round(page).getByText(/Launched on|paired with/i).count(), 0);
  await page.goto("http://localhost:3000/tokens?tab=established&launchpad=nonsense");
  await page.getByText("Nothing here right now").waitFor({ timeout: 30_000 });
  await chips.getByRole("button", { name: "All" }).click();
  await page.getByRole("listitem").nth(5).waitFor();
  await page.close();
}

/** A failing RPC shows an error that stays until callers load, instead of "Loading callers…". */
async function failure(callers: "busy" | "hang") {
  const { page, state } = await open(375, 667, { up: SOL, down: SOL, callers });
  const alert = round(page).getByRole("alert");
  await alert.waitFor({ timeout: 25_000 });
  if (callers === "busy") {
    await round(page).evaluate((e) => scrollTo(0, e.getBoundingClientRect().top + scrollY - 16));
    await page.screenshot({ path: `${out}/mobile-375-error.png` });
  }
  for (let i = 0; i < 24; i++) {
    assert.equal(await round(page).getByText("Loading callers…").count(), 0, "went back to loading");
    await page.waitForTimeout(500);
  }
  state.callers = "ok";
  await round(page).locator("tbody tr").nth(2).waitFor({ timeout: 25_000 });
  await page.close();
}

try {
  const results = await Promise.allSettled([layout(375, 667), layout(390, 844), pools(375, 667), pools(390, 844), failure("busy"), failure("hang"), tabs(375, 667), tabs(390, 844), tabs(1280, 900)]
    .concat([launchpads(375, 667), launchpads(390, 844), launchpads(1280, 900), expiries(375, 667), expiries(1280, 900)]));
  const failed = results.filter((r) => r.status === "rejected");
  for (const f of failed) console.error(f.reason);
  assert.equal(failed.length, 0);
  console.log("MOBILE E2E PASSED");
} finally {
  await browser.close();
}
